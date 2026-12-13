import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { parseSummary } from '../src/adapters/anthropic/ClaudeSummarizer.js';
import { MeetingProcessor } from '../src/core/MeetingProcessor.js';
import type { MeetingRecord, MeetingSummary } from '../src/core/types.js';
import { PermanentError, withRetry } from '../src/infra/async.js';
import { KeepAwake } from '../src/infra/keepAwake.js';
import { UtteranceSplitter } from '../src/infra/utteranceSplitter.js';

/** 48kHz mono 20ms 조각 */
function frame(amp: number): Buffer {
  const b = Buffer.alloc(1920);
  for (let i = 0; i < 960; i++) b.writeInt16LE(i % 2 ? amp : -amp, i * 2);
  return b;
}

function record20ms(frames: number[], opts: { softMs: number; hardMs: number }) {
  const out: { ms: number; startMs: number }[] = [];
  let clock = 0;
  const s = new UtteranceSplitter((pcm, startMs) => out.push({ ms: pcm.length / 96, startMs }), () => clock, opts);
  for (const amp of frames) {
    s.push(frame(amp));
    clock += 20;
  }
  s.flush();
  return out;
}

test('긴 발화 분할: 기준 길이를 넘으면 조용한 순간에 끊고 시작 시각을 이어 간다', () => {
  const loud = Array<number>(60).fill(3000);
  const out = record20ms([...loud, 10, ...loud], { softMs: 1000, hardMs: 5000 });
  assert.deepEqual(out, [{ ms: 1220, startMs: 0 }, { ms: 1200, startMs: 1220 }]);
});

test('긴 발화 분할: 조용한 순간이 없으면 최대 길이에서 끊고 소리를 잃지 않는다', () => {
  const out = record20ms(Array<number>(125).fill(3000), { softMs: 500, hardMs: 1000 });
  assert.deepEqual(out.map((o) => o.ms), [1000, 1000, 500]);
  assert.deepEqual(out.map((o) => o.startMs), [0, 1000, 2000]);
});

test('긴 발화 분할: 짧은 발화는 나누지 않고, 소리가 없으면 아무것도 내보내지 않는다', () => {
  assert.deepEqual(record20ms([3000, 0, 3000], { softMs: 1000, hardMs: 2000 }), [{ ms: 60, startMs: 0 }]);
  assert.deepEqual(record20ms([], { softMs: 1000, hardMs: 2000 }), []);
});

test('알림이 모두 실패해도 회의록은 끝까지 작성한다', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'notify-'));
  const summary: MeetingSummary = { title: 't', tldr: [], discussions: [], decisions: [], actionItems: [], openIssues: [] };
  const record: MeetingRecord = {
    id: 'm1', source: 'test', title: '', startedAt: '2026-12-13T00:00:00Z', participants: [], notifyTarget: 'c1',
    utterances: [{ speakerId: '1', speakerName: '가', startMs: 0, durationMs: 3000, file: 'a.wav' }],
  };
  const p = new MeetingProcessor({
    transcriber: { transcribe: async () => '안녕하세요' },
    summarizer: { summarize: async () => summary },
    repository: { save: async () => 'https://notion.so/x' },
    notifier: { notify: async () => { throw new Error('Missing Access'); } },
    sttConcurrency: 1,
  });
  assert.equal(await p.process(dir, record), 'https://notion.so/x');
});

test('요약이 잘리거나 거절되면 원인을 알린다', () => {
  const text = (t: string) => [{ type: 'text', text: t, citations: null }] as Parameters<typeof parseSummary>[0]['content'];
  assert.equal(parseSummary({ stop_reason: 'end_turn', content: text('{"title":"회의"}') }).title, '회의');
  assert.throws(() => parseSummary({ stop_reason: 'max_tokens', content: text('{"tit') }), /중간에 잘렸습니다/);
  assert.throws(() => parseSummary({ stop_reason: 'refusal', content: [] }), /거절/);
});

test('다시 해도 같은 실패는 재시도하지 않는다', async () => {
  let calls = 0;
  await assert.rejects(withRetry(async () => { calls++; throw new PermanentError('잘림'); }, 'x'), /잘림/);
  assert.equal(calls, 1);
});

test('잠자기 방지: 녹음과 처리가 모두 끝나야 해제한다', () => {
  let started = 0;
  let killed = 0;
  const awake = new KeepAwake(() => (started++, { kill: () => killed++ }));
  const recording = awake.acquire();
  const processing = awake.acquire();
  recording();
  recording(); // 중복 해제는 무시
  assert.deepEqual([started, killed], [1, 0]);
  processing();
  assert.deepEqual([started, killed], [1, 1]);
});
