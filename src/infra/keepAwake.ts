import { spawn, type ChildProcess } from 'node:child_process';

const startCaffeinate = (): ChildProcess | undefined => {
  if (process.platform !== 'darwin') return undefined;
  // -i: 자동 잠자기 방지, -w: 봇이 비정상 종료돼도 함께 끝난다. 덮개를 닫는 잠자기는 막지 못한다
  const child = spawn('/usr/bin/caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' });
  child.on('error', (err) => console.warn('[awake] 잠자기 방지 실패', err.message));
  child.unref();
  return child;
};

/** 녹음·처리하는 동안에만 Mac 이 자동으로 잠들지 않게 한다. 하나라도 쓰는 중이면 유지된다 */
export class KeepAwake {
  private holders = 0;
  private child?: { kill(): unknown };

  constructor(private readonly start: () => { kill(): unknown } | undefined = startCaffeinate) {}

  /** 잠자기를 막고, 해제 함수를 돌려준다 (여러 번 불러도 한 번만 해제) */
  acquire = (): (() => void) => {
    if (this.holders++ === 0) this.child = this.start();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (--this.holders === 0) {
        this.child?.kill();
        this.child = undefined;
      }
    };
  };
}
