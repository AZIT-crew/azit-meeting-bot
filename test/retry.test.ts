import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { minutesCommand } from '../src/adapters/discord/commands.js';
import { retryMessage } from '../src/adapters/discord/DiscordAudioSource.js';
import type { MeetingRecord } from '../src/core/types.js';
import { MeetingJobs } from '../src/infra/meetingJobs.js';
import { MeetingStore } from '../src/infra/meetingStore.js';

const NONE = new Set<string>();

async function setup() {
  const root = await mkdtemp(path.join(tmpdir(), 'retry-'));
  const store = new MeetingStore(root);
  const add = async (id: string, files: Record<string, unknown> = {}, utterances = 1): Promise<MeetingRecord> => {
    const dir = await store.create(id);
    const record: MeetingRecord = {
      id, source: 'test', title: '', startedAt: '2026-12-13T00:00:00Z', participants: [], notifyTarget: 'c1',
      utterances: Array.from({ length: utterances }, (_, i) => ({ speakerId: '1', speakerName: '가', startMs: i, durationMs: 1000, file: `audio/${i}.wav` })),
    };
    await store.saveManifest(dir, record);
    for (const [name, data] of Object.entries(files)) await writeFile(path.join(dir, name), JSON.stringify(data));
    return record;
  };
  return { root, store, add };
}

test('재처리 대상: 완성·녹음 중·말이 없던 회의를 건너뛰고 가장 최근 미완료 회의를 고른다', async () => {
  const { root, store, add } = await setup();
  await add('20261201-100000-aaaa');
  await add('20261202-100000-bbbb'); // 정답 (endedAt 이 없는, 녹음 중 꺼진 회의)
  await add('20261203-100000-cccc', { 'result.json': { url: 'u' } });
  await add('20261204-100000-dddd', { 'transcript.json': [] });
  await add('20261205-100000-eeee', {}, 0);
  await add('20261206-100000-ffff'); // 지금 녹음 중
  await mkdir(path.join(root, '20261207-100000-gggg')); // manifest 없음
  const found = await store.findLatestIncomplete(new Set(['20261206-100000-ffff']));
  assert.equal(found?.record.id, '20261202-100000-bbbb');
});

test('재처리: 처리 중에는 또 시작하지 않고, 실패로 끝나면 다시 할 수 있다', async () => {
  const { store, add } = await setup();
  await add('20261201-100000-aaaa');
  let calls = 0;
  let fail!: (e: Error) => void;
  const jobs = new MeetingJobs(store, () => (calls++, new Promise((_, reject) => (fail = reject))));
  assert.equal((await jobs.retryLatest(NONE)).status, 'started');
  assert.equal((await jobs.retryLatest(NONE)).status, 'running');
  assert.equal(calls, 1);
  fail(new Error('Notion 실패'));
  await new Promise((r) => setImmediate(r));
  assert.equal((await jobs.retryLatest(NONE)).status, 'started');
  assert.equal(calls, 2);
});

test('재처리: 대상이 없거나 녹음 전용 모드면 알려준다', async () => {
  const { store } = await setup();
  assert.equal((await new MeetingJobs(store, async () => {}).retryLatest(NONE)).status, 'none');
  assert.equal((await new MeetingJobs(store).retryLatest(NONE)).status, 'disabled');
});

test('manifest 를 동시에 저장해도 마지막 내용이 온전히 남는다', async () => {
  const { store, add } = await setup();
  const record = await add('20261201-100000-aaaa');
  const dir = store.dirOf(record.id);
  await Promise.all(Array.from({ length: 30 }, (_, i) => store.saveManifest(dir, { ...record, title: `${i}` })));
  assert.equal((JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8')) as MeetingRecord).title, '29');
  assert.deepEqual((await readdir(dir)).sort(), ['audio', 'manifest.json']);
});

test('/회의록 재처리 명령이 등록 목록에 있다', () => {
  const sub = minutesCommand.toJSON().options?.find((o) => o.name === 'retry');
  assert.equal(sub?.name_localizations?.ko, '재처리');
});

test('재처리 답장에 회의와 결과가 올라갈 채널이 나온다', async () => {
  const { add } = await setup();
  const record = { ...(await add('20261201-100000-aaaa')), title: '주간회의' };
  const msg = retryMessage({ status: 'started', record });
  assert.match(msg, /"주간회의"/);
  assert.match(msg, /<#c1>/);
});
