import { spawn } from 'node:child_process';

export interface RunOptions {
  stdin?: string;
  cwd?: string;
  timeoutMs: number;
}

/** 외부 프로그램에 넘길 환경변수. 봇 토큰·API 키가 새지 않도록 필요한 것만 허용한다 */
const ENV_ALLOWLIST = ['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'LANG', 'LC_ALL'];

/** 외부 프로그램용 환경변수 (허용 목록만) */
export function safeEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(ENV_ALLOWLIST.flatMap((k) => (process.env[k] ? [[k, process.env[k]]] : [])));
}

/** 셸을 거치지 않고 외부 프로그램을 실행해 stdout 을 돌려준다. 실패하면 stderr 끝부분을 담아 throw */
export function runCommand(bin: string, args: string[], opts: RunOptions): Promise<string> {
  const env = safeEnv();
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd: opts.cwd, env, timeout: opts.timeoutMs, killSignal: 'SIGKILL' });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (c: Buffer) => out.push(c));
    child.stderr.on('data', (c: Buffer) => err.push(c));
    child.on('error', (e: NodeJS.ErrnoException) =>
      reject(e.code === 'ENOENT' ? new Error(`실행 파일을 찾을 수 없습니다: ${bin}`) : e),
    );
    child.on('close', (code, signal) => {
      const stdout = Buffer.concat(out).toString('utf8');
      if (code === 0) return resolve(stdout);
      const detail = (Buffer.concat(err).toString('utf8').trim() || stdout.trim()).slice(-500);
      reject(new Error(`${bin} 실행 실패 (${signal ? `시그널 ${signal}, 시간 초과 가능` : `코드 ${code}`}): ${detail}`));
    });
    child.stdin.on('error', () => {}); // 먼저 종료된 경우의 EPIPE. 원인은 close 에서 보고한다
    child.stdin.end(opts.stdin ?? '');
  });
}
