import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { WhisperServerTranscriber } from '../src/adapters/whisper/WhisperServerTranscriber.js';

/** whisper-server 흉내: 받은 인자를 기록하고, /inference 에 고정 문장을 돌려준다 */
async function fakeServer(script: string) {
  const dir = await mkdtemp(path.join(tmpdir(), 'wserver-'));
  const bin = path.join(dir, 'fake-server.cjs');
  await writeFile(bin, `#!${process.execPath}\n${script}`);
  await chmod(bin, 0o755);
  const wav = path.join(dir, 'a.wav');
  await writeFile(wav, 'RIFF');
  return { dir, bin, wav, log: path.join(dir, 'starts.log'), pidFile: path.join(dir, 'server.pid') };
}

const WORKING = (log: string) => `
const fs = require('node:fs'), http = require('node:http');
const args = process.argv.slice(2), port = Number(args[args.indexOf('--port') + 1]);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + '\\n');
http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/inference') {
    req.resume();
    req.on('end', () => res.end(JSON.stringify({ text: ' 안녕하세요.\\n 회의 시작할게요.\\n' })));
  } else res.end('ok');
}).listen(port, '127.0.0.1');
`;

const opts = (f: Awaited<ReturnType<typeof fakeServer>>, fallback = async () => '대신 전사') => ({
  bin: f.bin,
  modelPath: '/model.bin',
  vocabularyHint: '에린',
  idleMs: 200,
  startTimeoutMs: 10_000,
  pidFile: f.pidFile,
  fallback: { transcribe: fallback },
});

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test('Whisper 서버: 한 번만 켜서 여러 발화를 전사하고, 쉬면 끈다', async () => {
  const f = await fakeServer('');
  await writeFile(f.bin, `#!${process.execPath}\n${WORKING(f.log)}`);
  const t = new WhisperServerTranscriber(opts(f));
  const results = await Promise.all([t.transcribe(f.wav), t.transcribe(f.wav), t.transcribe(f.wav)]);
  assert.deepEqual(results, Array(3).fill('안녕하세요. 회의 시작할게요.'));
  const starts = (await readFile(f.log, 'utf8')).trim().split('\n').map((l) => JSON.parse(l) as string[]);
  assert.equal(starts.length, 1);
  assert.equal(starts[0]![starts[0]!.indexOf('--language') + 1], 'ko');
  assert.equal(starts[0]![starts[0]!.indexOf('--prompt') + 1], '에린');
  assert.equal(starts[0]![starts[0]!.indexOf('--host') + 1], '127.0.0.1');

  const pid = Number(await readFile(f.pidFile, 'utf8'));
  assert.ok(alive(pid));
  await new Promise((r) => setTimeout(r, 800));
  assert.ok(!alive(pid), '쉬는 동안 서버가 꺼져야 한다');
  await assert.rejects(readFile(f.pidFile), /ENOENT/);

  // 다음 회의 때 다시 켜진다
  assert.equal(await t.transcribe(f.wav), '안녕하세요. 회의 시작할게요.');
  assert.equal((await readFile(f.log, 'utf8')).trim().split('\n').length, 2);
  await t.stop();
});

test('Whisper 서버: 켜지지 않으면 발화마다 실행하는 방식으로 대신 전사한다', async () => {
  const f = await fakeServer(`console.error('모델을 읽을 수 없음'); process.exit(1);`);
  const t = new WhisperServerTranscriber(opts(f));
  assert.equal(await t.transcribe(f.wav), '대신 전사');
});

test('Whisper 서버: 봇이 강제 종료돼 남은 서버는 다음에 켤 때 정리한다', async () => {
  const f = await fakeServer('');
  await writeFile(f.bin, `#!${process.execPath}\n${WORKING(f.log)}`);
  const first = new WhisperServerTranscriber({ ...opts(f), idleMs: 60_000 });
  await first.transcribe(f.wav);
  const orphan = Number(await readFile(f.pidFile, 'utf8'));
  // fake-server.cjs 는 whisper-server 라는 이름이 아니라 정리 대상이 아니므로, 이름 확인이 동작하는지만 본다
  const second = new WhisperServerTranscriber(opts(f));
  await second.transcribe(f.wav);
  assert.ok(alive(orphan), '이름이 whisper-server 가 아닌 프로세스는 끄지 않는다');
  await first.stop();
  await second.stop();
});
