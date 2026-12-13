import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { SilenceSkippingTranscriber } from '../src/adapters/SilenceSkippingTranscriber.js';
import { loudestWindowDb, toWav16k } from '../src/infra/wav.js';

/** [초, 진폭] 구간을 이어 붙인 사각파 WAV */
function wav(...parts: [seconds: number, amp: number][]): Buffer {
  return toWav16k(
    Buffer.concat(
      parts.map(([sec, amp]) => {
        const b = Buffer.alloc(sec * 16000 * 2);
        for (let i = 0; i < b.length / 2; i++) b.writeInt16LE(i % 2 ? amp : -amp, i * 2);
        return b;
      }),
    ),
  );
}

test('음량 계산: 조용한 구간이 길어도 가장 큰 구간을 기준으로 한다', () => {
  assert.equal(loudestWindowDb(wav([1, 0])), -Infinity);
  assert.ok(Math.abs(loudestWindowDb(wav([9, 0], [0.6, 3277])) - -20) < 0.1);
});

test('무음 제외: 작은 소리는 STT 를 부르지 않고, 말소리는 그대로 전사한다', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'silence-'));
  const quiet = path.join(dir, 'quiet.wav');
  const loud = path.join(dir, 'loud.wav');
  await writeFile(quiet, wav([1, 100])); // 약 -50dB
  await writeFile(loud, wav([1, 1000])); // 약 -30dB
  const calls: string[] = [];
  const t = new SilenceSkippingTranscriber({ transcribe: async (f) => (calls.push(f), '안녕하세요') }, -40);
  assert.equal(await t.transcribe(quiet), '');
  assert.equal(await t.transcribe(loud), '안녕하세요');
  assert.deepEqual(calls, [loud]);
});
