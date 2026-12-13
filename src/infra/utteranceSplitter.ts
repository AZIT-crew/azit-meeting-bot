const BYTES_PER_MS = 96; // 48kHz mono 16bit

export interface SplitOptions {
  /** 이 길이를 넘으면 조용한 순간에 끊는다 */
  softMs: number;
  /** 조용한 순간이 없어도 이 길이에서는 끊는다 */
  hardMs: number;
  /** 이보다 작은 조각(20ms)을 조용한 순간으로 본다 (dBFS) */
  quietDb: number;
}

const DEFAULTS: SplitOptions = { softMs: 50_000, hardMs: 60_000, quietDb: -45 };

/**
 * 한 사람의 PCM 을 모으다가 너무 길어지면 나눠서 내보낸다.
 * 소음이 계속 들어오는 사람은 무음으로 끊기지 않아, 그대로 두면 메모리에만 쌓이고 봇이 꺼질 때 모두 사라진다.
 */
export class UtteranceSplitter {
  private chunks: Buffer[] = [];
  private bytes = 0;
  private startMs = 0;
  private readonly opts: SplitOptions;

  constructor(
    private readonly emit: (pcm48k: Buffer, startMs: number) => void,
    /** 회의 시작 기준 현재 시각(ms) */
    private readonly now: () => number,
    opts: Partial<SplitOptions> = {},
  ) {
    this.opts = { ...DEFAULTS, ...opts };
  }

  push(chunk: Buffer): void {
    if (this.bytes === 0) this.startMs = this.now();
    this.chunks.push(chunk);
    this.bytes += chunk.length;
    const ms = this.bytes / BYTES_PER_MS;
    if (ms >= this.opts.hardMs || (ms >= this.opts.softMs && rmsDb(chunk) < this.opts.quietDb)) this.flush();
  }

  flush(): void {
    if (this.bytes === 0) return;
    const pcm = Buffer.concat(this.chunks);
    this.chunks = [];
    this.bytes = 0;
    this.emit(pcm, this.startMs);
  }
}

function rmsDb(pcm: Buffer): number {
  const samples = Math.floor(pcm.length / 2);
  if (samples === 0) return -Infinity;
  let sum = 0;
  for (let i = 0; i < samples; i++) sum += pcm.readInt16LE(i * 2) ** 2;
  return 10 * Math.log10(sum / samples / 32768 ** 2);
}
