import { spawn, type ChildProcess } from 'node:child_process';
import { openAsBlob } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import path from 'node:path';
import type { Transcriber } from '../../core/types.js';
import { runCommand, safeEnv } from '../../infra/runCommand.js';

export interface WhisperServerOptions {
  bin: string;
  modelPath: string;
  vocabularyHint?: string;
  /** 마지막 전사 후 이 시간 동안 요청이 없으면 서버를 끈다 */
  idleMs: number;
  /** 서버가 이 시간 안에 준비되지 않으면 포기하고 fallback 을 쓴다 */
  startTimeoutMs: number;
  /** 봇이 강제 종료돼 남은 서버를 다음 실행 때 정리하기 위한 기록 */
  pidFile: string;
  /** 서버를 켜지 못했을 때 쓰는 전사기 (발화마다 whisper-cli 실행) */
  fallback: Transcriber;
}

interface RunningServer {
  child: ChildProcess;
  url: string;
}

/** 봇 프로세스가 어떤 이유로든 끝나면 함께 끈다 */
const children = new Set<ChildProcess>();
process.on('exit', () => {
  for (const c of children) c.kill('SIGKILL');
});

/**
 * whisper.cpp 서버를 필요할 때만 켜서 쓰는 STT 어댑터.
 * 발화마다 모델(약 1.6GB)을 다시 읽는 whisper-cli 와 달리 모델을 한 번만 읽는다.
 * 첫 전사 요청 때 서버를 켜고, 요청이 idleMs 동안 없으면 끈다.
 */
export class WhisperServerTranscriber implements Transcriber {
  private server?: Promise<RunningServer | undefined>;
  private idleTimer?: NodeJS.Timeout;
  private inFlight = 0;

  constructor(private readonly opts: WhisperServerOptions) {}

  async transcribe(wavPath: string): Promise<string> {
    clearTimeout(this.idleTimer);
    this.inFlight++;
    try {
      const server = await (this.server ??= this.start());
      if (!server) return await this.opts.fallback.transcribe(wavPath);
      return await this.request(server, wavPath);
    } finally {
      if (--this.inFlight === 0) {
        this.idleTimer = setTimeout(() => void this.stop(), this.opts.idleMs);
        this.idleTimer.unref();
      }
    }
  }

  /** 서버를 끈다. 다음 전사 요청 때 다시 켜진다 */
  async stop(): Promise<void> {
    const pending = this.server;
    this.server = undefined;
    const server = await pending;
    if (!server) return;
    await killAndWait(server.child);
    await rm(this.opts.pidFile, { force: true });
    console.log('[whisper] 서버 종료');
  }

  private async start(): Promise<RunningServer | undefined> {
    const { bin, modelPath, vocabularyHint, pidFile } = this.opts;
    await killStale(pidFile);
    const port = await freePort();
    const child = spawn(
      bin,
      [
        '--model', modelPath,
        '--host', '127.0.0.1',
        '--port', String(port),
        '--language', 'ko',
        // whisper-cli 어댑터와 같은 이유로, 힌트가 없을 때만 앞 구간 문맥을 끊는다
        ...(vocabularyHint ? ['--prompt', vocabularyHint] : ['--max-context', '0']),
      ],
      { env: safeEnv(), stdio: ['ignore', 'ignore', 'pipe'] },
    );
    children.add(child);
    let stderrTail = '';
    child.stderr?.on('data', (c: Buffer) => (stderrTail = (stderrTail + c.toString('utf8')).slice(-1000)));
    // 터미널 재처리(npm run reprocess)가 서버 때문에 끝나지 않는 일이 없게 한다. 종료 시 exit 핸들러가 끈다
    child.unref();
    (child.stderr as unknown as { unref?: () => void } | null)?.unref?.();
    let exited = false;
    child.once('error', () => (exited = true));
    child.once('exit', () => {
      exited = true;
      children.delete(child);
      // 처리 도중 서버가 죽으면 다음 요청 때 새로 켠다
      if (this.server === started) this.server = undefined;
    });

    const started = (async () => {
      const url = `http://127.0.0.1:${port}`;
      const t0 = Date.now();
      try {
        if (child.pid) await writeFile(pidFile, String(child.pid));
        while (!(await isUp(url))) {
          if (exited) throw new Error(`서버가 바로 종료됨: ${stderrTail.trim().slice(-300) || '출력 없음'}`);
          if (Date.now() - t0 > this.opts.startTimeoutMs) throw new Error('준비 시간 초과');
          await new Promise((r) => setTimeout(r, 200));
        }
        console.log(`[whisper] 서버 시작 (${((Date.now() - t0) / 1000).toFixed(1)}초)`);
        return { child, url };
      } catch (err) {
        console.warn(`[whisper] 서버를 켜지 못해 발화마다 실행하는 방식으로 전사합니다: ${(err as Error).message}`);
        await killAndWait(child);
        await rm(pidFile, { force: true });
        return undefined;
      }
    })();
    return started;
  }

  private async request(server: RunningServer, wavPath: string): Promise<string> {
    const form = new FormData();
    form.append('file', await openAsBlob(wavPath), path.basename(wavPath));
    form.append('response_format', 'json');
    const res = await fetch(`${server.url}/inference`, { method: 'POST', body: form, signal: AbortSignal.timeout(10 * 60_000) });
    const body = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
    if (!res.ok || body.error) throw new Error(`whisper 서버 오류 (${res.status}): ${body.error ?? '응답을 읽을 수 없음'}`);
    return (body.text ?? '').replace(/\s+/g, ' ').trim();
  }
}

async function isUp(url: string): Promise<boolean> {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1000) })).ok;
  } catch {
    return false;
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const addr = s.address();
      s.close(() => (typeof addr === 'object' && addr ? resolve(addr.port) : reject(new Error('포트를 찾을 수 없습니다'))));
    });
  });
}

async function killAndWait(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((r) => child.once('exit', () => r()));
  child.kill('SIGTERM');
  const timer = setTimeout(() => child.kill('SIGKILL'), 5_000);
  await exited;
  clearTimeout(timer);
}

/** 봇이 강제 종료되며 남긴 서버가 있으면 끈다. 다른 프로그램을 끄지 않도록 이름을 확인한다 */
async function killStale(pidFile: string): Promise<void> {
  const pid = Number(await readFile(pidFile, 'utf8').catch(() => ''));
  if (!Number.isInteger(pid) || pid <= 0) return;
  const name = await runCommand('ps', ['-p', String(pid), '-o', 'comm='], { timeoutMs: 5_000 }).catch(() => '');
  if (name.includes('whisper-server')) {
    process.kill(pid, 'SIGKILL');
    console.log(`[whisper] 이전에 남은 서버(${pid})를 정리했습니다`);
  }
  await rm(pidFile, { force: true });
}
