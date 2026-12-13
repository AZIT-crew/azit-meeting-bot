import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ClaudeCodeSummarizer } from '../src/adapters/claude-code/ClaudeCodeSummarizer.js';
import { WhisperLocalTranscriber } from '../src/adapters/whisper/WhisperLocalTranscriber.js';
import type { MeetingRecord } from '../src/core/types.js';

/** 받은 인자·stdin·환경변수를 call.json 에 남기고 정해진 stdout 을 내는 가짜 실행 파일 */
async function fakeBin(stdout: string, exitCode = 0) {
  const dir = await mkdtemp(path.join(tmpdir(), 'fakebin-'));
  const bin = path.join(dir, 'fake.cjs');
  const callFile = path.join(dir, 'call.json');
  await writeFile(
    bin,
    `#!${process.execPath}
const fs = require('node:fs');
const stdin = fs.readFileSync(0, 'utf8');
fs.writeFileSync(${JSON.stringify(callFile)}, JSON.stringify({ args: process.argv.slice(2), stdin, env: process.env }));
process.stdout.write(${JSON.stringify(stdout)});
process.exitCode = ${exitCode};
`,
  );
  await chmod(bin, 0o755);
  return { dir, bin, call: async () => JSON.parse(await readFile(callFile, 'utf8')) };
}

const record: MeetingRecord = {
  id: 'm1',
  source: 'test',
  title: '',
  startedAt: '2026-12-13T00:00:00Z',
  participants: [{ id: 'u1', name: '민수' }],
  utterances: [],
  notifyTarget: 'c1',
};
const transcript = [{ speakerName: '민수', startMs: 0, endMs: 1000, text: '배포는 수요일로 하죠' }];
const summary = { title: '배포 회의', tldr: [], discussions: [], decisions: [], actionItems: [], openIssues: [] };

test('로컬 Whisper: 한국어로 실행하고 구간별 출력에서 문장만 이어 붙인다', async () => {
  const f = await fakeBin('read_audio_data: 로그\n\n[00:00:00.000 --> 00:00:29.980]   안녕하세요.\n[00:00:30.000 --> 00:00:39.280]   회의 시작할게요.\n');
  const model = path.join(f.dir, 'model.bin');
  await writeFile(model, '');
  assert.equal(await new WhisperLocalTranscriber(f.bin, model, 'Kafka').transcribe('/a b.wav'), '안녕하세요. 회의 시작할게요.');
  const { args } = await f.call();
  assert.equal(args[args.indexOf('--language') + 1], 'ko');
  assert.ok(!args.includes('--no-timestamps')); // 긴 발화 누락 방지
  assert.equal(args[args.indexOf('--file') + 1], '/a b.wav');
  assert.equal(args[args.indexOf('--prompt') + 1], 'Kafka');
  assert.ok(!args.includes('--max-context')); // 0 으로 주면 힌트가 무시된다
});

test('로컬 Whisper: 모델 파일이 없으면 경로를 알려준다', async () => {
  await assert.rejects(new WhisperLocalTranscriber('x', '/없는/모델.bin').transcribe('a.wav'), /모델 파일이 없습니다: \/없는\/모델\.bin/);
});

test('Claude Code: 도구를 끄고 비밀값 없이 실행해 구조화된 결과를 받는다', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-secret';
  try {
    const f = await fakeBin(JSON.stringify({ is_error: false, result: '', structured_output: summary }));
    const res = await new ClaudeCodeSummarizer(f.bin, 'model-x').summarize({ record: { ...record, title: '지정 제목' }, transcript });
    assert.equal(res.title, '지정 제목');
    const { args, stdin, env } = await f.call();
    assert.equal(args[args.indexOf('--tools') + 1], '');
    assert.match(stdin, /민수: 배포는 수요일로 하죠/);
    assert.equal(env.ANTHROPIC_API_KEY, undefined);
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
  }
});

test('Claude Code: 오류 응답과 비정상 종료는 실패로 처리', async () => {
  const limited = await fakeBin(JSON.stringify({ is_error: true, result: '사용 한도 도달' }));
  await assert.rejects(new ClaudeCodeSummarizer(limited.bin, 'm').summarize({ record, transcript }), /사용 한도 도달/);
  const crashed = await fakeBin('로그인 필요', 1);
  await assert.rejects(new ClaudeCodeSummarizer(crashed.bin, 'm').summarize({ record, transcript }), /코드 1.*로그인 필요/);
});
