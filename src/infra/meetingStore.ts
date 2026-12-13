import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { MeetingRecord } from '../core/types.js';

/** data/meetings/<meetingId>/{manifest.json, audio/*.wav, result.json} */
export class MeetingStore {
  constructor(private readonly root: string) {}

  dirOf(meetingId: string): string {
    return path.join(this.root, meetingId);
  }

  async create(meetingId: string): Promise<string> {
    const dir = this.dirOf(meetingId);
    await mkdir(path.join(dir, 'audio'), { recursive: true });
    return dir;
  }

  private manifestWrites = new Map<string, Promise<void>>(); // dir → 마지막 쓰기

  /**
   * 녹음 중에도 발화마다 호출되므로 순서대로 쓰고,
   * 쓰는 도중 꺼져도 파일이 깨지지 않도록 임시 파일에 쓴 뒤 이름을 바꾼다.
   */
  async saveManifest(dir: string, record: MeetingRecord): Promise<void> {
    const json = JSON.stringify(record, null, 2);
    const file = path.join(dir, 'manifest.json');
    const prev = this.manifestWrites.get(dir) ?? Promise.resolve();
    const write = prev
      .catch(() => {})
      .then(async () => {
        await writeFile(`${file}.tmp`, json);
        await rename(`${file}.tmp`, file);
      });
    this.manifestWrites.set(dir, write);
    try {
      await write;
    } finally {
      if (this.manifestWrites.get(dir) === write) this.manifestWrites.delete(dir);
    }
  }

  /** 회의록이 완성되지 않은 가장 최근 회의. 인식된 말이 없었거나 원본이 지워져 다시 해도 소용없는 회의는 건너뛴다 */
  async findLatestIncomplete(excludeIds: ReadonlySet<string>): Promise<{ dir: string; record: MeetingRecord } | undefined> {
    const ids = await readdir(this.root).catch(() => [] as string[]);
    // 회의 ID 가 날짜·시각으로 시작하므로 이름 역순이 최신순이다
    for (const id of ids.sort().reverse()) {
      if (excludeIds.has(id)) continue;
      const dir = this.dirOf(id);
      const files = await readdir(dir).catch(() => [] as string[]);
      if (!files.includes('manifest.json') || files.includes('result.json')) continue;
      try {
        const record = await MeetingStore.loadManifest(dir);
        if (record.utterances.length === 0) continue;
        if (files.includes('transcript.json')) {
          const transcript = JSON.parse(await readFile(path.join(dir, 'transcript.json'), 'utf8')) as unknown[];
          if (transcript.length === 0) continue;
        } else if (!files.includes('audio')) continue;
        return { dir, record };
      } catch (err) {
        console.warn(`[store] ${id} 를 읽을 수 없어 건너뜀: ${(err as Error).message}`);
      }
    }
    return undefined;
  }

  static async loadManifest(dir: string): Promise<MeetingRecord> {
    return JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8')) as MeetingRecord;
  }

  static async saveJson(dir: string, name: string, data: unknown): Promise<void> {
    await writeFile(path.join(dir, name), JSON.stringify(data, null, 2));
  }

  /** 보관 기간이 지난 회의의 원본 오디오 삭제 (manifest·결과 JSON 은 남김) */
  async purgeOldAudio(retentionDays: number): Promise<number> {
    const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
    let purged = 0;
    let entries: string[] = [];
    try {
      entries = await readdir(this.root);
    } catch {
      return 0;
    }
    for (const id of entries) {
      const audioDir = path.join(this.root, id, 'audio');
      try {
        const s = await stat(audioDir);
        if (s.mtimeMs < cutoff) {
          await rm(audioDir, { recursive: true, force: true });
          purged++;
        }
      } catch {
        /* audio 폴더 없음 */
      }
    }
    return purged;
  }
}
