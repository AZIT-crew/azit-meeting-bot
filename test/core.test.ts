import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Readable } from 'node:stream';
import prism from 'prism-media';
import OpusScript from 'opusscript';
import { MeetingProcessor } from '../src/core/MeetingProcessor.js';
import { formatTimestamp, isLikelyHallucination, mergeSegments } from '../src/core/transcript.js';
import type { MeetingRecord, MeetingSummary } from '../src/core/types.js';
import { chunkArray, chunkText, summaryBlocks } from '../src/adapters/notion/blocks.js';
import { downsample48kTo16k, pcm16kDurationMs, toWav16k } from '../src/infra/wav.js';

test('48k → 16k 다운샘플과 WAV 헤더', () => {
  const pcm48 = Buffer.alloc(48000 * 2); // 1초
  const pcm16 = downsample48kTo16k(pcm48);
  assert.equal(pcm16.length, 16000 * 2);
  assert.equal(pcm16kDurationMs(pcm16.length), 1000);
  const wav = toWav16k(pcm16);
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.readUInt32LE(24), 16000);
  assert.equal(wav.readUInt32LE(40), pcm16.length);
});

test('prism + opusscript 로 opus 패킷을 PCM 으로 디코딩할 수 있다', async () => {
  const enc = new OpusScript(48000, 1, OpusScript.Application.VOIP);
  const frame = Buffer.alloc(960 * 2); // 20ms 무음
  const packets = Array.from({ length: 50 }, () => Buffer.from(enc.encode(frame, 960))); // 1초
  const decoder = new prism.opus.Decoder({ rate: 48000, channels: 1, frameSize: 960 });
  const chunks: Buffer[] = [];
  decoder.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise((r) => decoder.on('end', r));
  Readable.from(packets).pipe(decoder);
  await done;
  assert.equal(Buffer.concat(chunks).length, 48000 * 2);
  enc.delete();
});

test('환각 문장 필터', () => {
  assert.equal(isLikelyHallucination('시청해주셔서 감사합니다.', 1200), true);
  assert.equal(isLikelyHallucination('', 1200), true);
  assert.equal(isLikelyHallucination('배포는 금요일에 하죠', 1500), false);
  assert.equal(
    isLikelyHallucination('오늘 발표 영상 마지막에 시청해주셔서 감사합니다 라고 넣을지 논의해봐야 할 것 같아요', 6000),
    false,
  );
});

test('같은 화자의 가까운 발화는 합치고, 다른 화자가 끼면 분리', () => {
  const merged = mergeSegments([
    { speakerName: 'A', startMs: 0, endMs: 2000, text: '안녕하세요' },
    { speakerName: 'A', startMs: 3000, endMs: 5000, text: '시작할게요' },
    { speakerName: 'B', startMs: 5500, endMs: 7000, text: '네' },
    { speakerName: 'A', startMs: 7200, endMs: 9000, text: '첫 안건은' },
    { speakerName: 'A', startMs: 20000, endMs: 21000, text: '다음으로' },
  ]);
  assert.deepEqual(
    merged.map((s) => s.text),
    ['안녕하세요 시작할게요', '네', '첫 안건은', '다음으로'],
  );
  assert.equal(formatTimestamp(3_723_000), '01:02:03');
});

test('Notion 제한에 맞춘 분할', () => {
  assert.equal(chunkText('가'.repeat(4500)).length, 3);
  assert.equal(chunkArray(Array.from({ length: 250 })).length, 3);
  const blocks = summaryBlocks({
    title: 't', tldr: ['a'], discussions: [], decisions: [], openIssues: [],
    actionItems: [{ owner: null, task: 'API 문서 정리', due: null }],
  });
  assert.ok(JSON.stringify(blocks).includes('API 문서 정리 — 담당 미정'));
});

/* ---------- MeetingProcessor (가짜 어댑터) ---------- */

async function fixture(n: number) {
  const dir = await mkdtemp(path.join(tmpdir(), 'mtg-'));
  await mkdir(path.join(dir, 'audio'));
  const record: MeetingRecord = {
    id: 'm1', source: 'test', title: '', startedAt: new Date().toISOString(),
    participants: [{ id: '1', name: '호록' }], notifyTarget: 'ch', utterances: [],
  };
  for (let i = 0; i < n; i++) {
    const file = `audio/${i}.wav`;
    await writeFile(path.join(dir, file), 'x');
    record.utterances.push({ speakerId: '1', speakerName: '호록', startMs: i * 10_000, durationMs: 3000, file });
  }
  return { dir, record };
}

const summary: MeetingSummary = { title: '주간회의', tldr: [], discussions: [], decisions: [], actionItems: [], openIssues: [] };

test('파이프라인 성공 + 재처리 시 캐시 사용', async () => {
  const { dir, record } = await fixture(3);
  const messages: string[] = [];
  let sttCalls = 0;
  let saves = 0;
  const p = new MeetingProcessor({
    transcriber: { transcribe: async (f) => (sttCalls++, `발화 ${path.basename(f)}`) },
    summarizer: { summarize: async () => summary },
    repository: { save: async () => (saves++, 'https://notion.so/x') },
    notifier: { notify: async (_t, m) => void messages.push(m) },
    sttConcurrency: 2,
  });

  assert.equal(await p.process(dir, record), 'https://notion.so/x');
  assert.equal(sttCalls, 3);
  assert.ok(messages.at(-1)!.includes('회의록 작성 완료: 주간회의'));
  assert.ok(JSON.parse(await readFile(path.join(dir, 'transcript.json'), 'utf8')).length > 0);

  await p.process(dir, record); // result.json 존재 → 중복 페이지 생성 안 함
  assert.equal(saves, 1);
  assert.equal(sttCalls, 3);
});

test('STT 실패가 20% 를 넘으면 중단하고 실패 알림', async () => {
  const { dir, record } = await fixture(5);
  const messages: string[] = [];
  const p = new MeetingProcessor({
    // 0, 1번 파일은 재시도해도 계속 실패 (2/5 = 40%)
    transcriber: {
      transcribe: async (f) => {
        if (/[01]\.wav$/.test(f)) throw new Error('boom');
        return '텍스트';
      },
    },
    summarizer: { summarize: async () => summary },
    repository: { save: async () => 'u' },
    notifier: { notify: async (_t, m) => void messages.push(m) },
    sttConcurrency: 5,
  });
  await assert.rejects(p.process(dir, record), /STT 실패가 너무 많습니다/);
  assert.ok(messages.at(-1)!.startsWith('❌'));
});
