import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { mapLimit, withRetry } from '../infra/async.js';
import { normalizeSummary, verifyQuotes } from './quotes.js';
import { isLikelyHallucination, mergeSegments } from './transcript.js';
import type {
  MeetingRecord,
  MeetingSummary,
  MinutesRepository,
  Notifier,
  Summarizer,
  Transcriber,
  TranscriptSegment,
} from './types.js';

export interface MeetingProcessorDeps {
  transcriber: Transcriber;
  summarizer: Summarizer;
  repository: MinutesRepository;
  notifier: Notifier;
  sttConcurrency: number;
  /** 실패 알림에 붙일 재처리 방법 안내 (플랫폼마다 다르다) */
  retryHint?: string;
}

/**
 * 회의 디렉터리 하나를 받아 STT → 병합 → 요약 → 저장 → 알림.
 * 단계별 결과를 JSON 으로 캐시하므로, 중간에 실패해도 재처리 시 끝난 단계는 건너뛴다.
 *   transcript.json → summary.json → result.json
 */
export class MeetingProcessor {
  constructor(private readonly deps: MeetingProcessorDeps) {}

  async process(dir: string, record: MeetingRecord, opts: { force?: boolean } = {}): Promise<string | undefined> {
    try {
      const existing = opts.force ? undefined : await readJson<{ url: string }>(dir, 'result.json');
      if (existing) {
        await this.notify(record.notifyTarget, `✅ 이미 작성된 회의록입니다: ${existing.url}`);
        return existing.url;
      }

      await this.notify(record.notifyTarget, `⏳ 회의록 작성 중… (발화 ${record.utterances.length}개)`);

      const transcript = await this.cached(dir, 'transcript.json', opts.force, () => this.transcribe(dir, record));
      if (transcript.length === 0) {
        await this.notify(record.notifyTarget, '⚠️ 인식된 발화가 없어 회의록을 만들지 않았습니다.');
        return undefined;
      }

      const summary = normalizeSummary(
        await this.cached(dir, 'summary.json', opts.force, async () =>
          verifyQuotes(await withRetry(() => this.deps.summarizer.summarize({ record, transcript }), 'summarize'), transcript),
        ),
      );

      const url = await withRetry(() => this.deps.repository.save({ record, summary, transcript }), 'notion save');
      await writeFile(path.join(dir, 'result.json'), JSON.stringify({ url }, null, 2));

      await this.notify(record.notifyTarget, completionMessage(summary, url));
      return url;
    } catch (err) {
      console.error(`[processor] ${record.id} 실패`, err);
      await this.notify(
        record.notifyTarget,
        `❌ 회의록 작성 실패: ${(err as Error).message}\n녹음은 보존되어 있습니다. ${this.deps.retryHint ?? `서버에서 \`npm run reprocess -- ${dir}\` 로 다시 시도할 수 있습니다.`}`,
      );
      throw err;
    }
  }

  /** 알림은 부가 기능이다. 채널 권한 등으로 실패해도 회의록 작성은 계속한다 */
  private async notify(target: string, message: string): Promise<void> {
    try {
      await this.deps.notifier.notify(target, message);
    } catch (err) {
      console.warn(`[processor] 알림 실패 (${(err as Error).message}): ${message.split('\n')[0]}`);
    }
  }

  private async transcribe(dir: string, record: MeetingRecord): Promise<TranscriptSegment[]> {
    let failed = 0;
    const raw = await mapLimit(record.utterances, this.deps.sttConcurrency, async (u) => {
      try {
        const text = await withRetry(() => this.deps.transcriber.transcribe(path.join(dir, u.file)), `stt ${u.file}`);
        if (isLikelyHallucination(text, u.durationMs)) return null;
        return { speakerName: u.speakerName, startMs: u.startMs, endMs: u.startMs + u.durationMs, text };
      } catch (err) {
        failed++;
        console.warn(`[processor] STT 실패 ${u.file}: ${(err as Error).message}`);
        return null;
      }
    });

    // 일부 실패는 감수하되, 너무 많이 빠지면 회의록을 믿을 수 없으므로 중단
    if (record.utterances.length > 0 && failed / record.utterances.length > 0.2) {
      throw new Error(`STT 실패가 너무 많습니다 (${failed}/${record.utterances.length})`);
    }
    const segments = raw.filter((s): s is TranscriptSegment => s !== null).sort((a, b) => a.startMs - b.startMs);
    return mergeSegments(segments);
  }

  private async cached<T>(dir: string, name: string, force: boolean | undefined, produce: () => Promise<T>): Promise<T> {
    if (!force) {
      const hit = await readJson<T>(dir, name);
      if (hit !== undefined) return hit;
    }
    const value = await produce();
    await writeFile(path.join(dir, name), JSON.stringify(value, null, 2));
    return value;
  }
}

function completionMessage(summary: MeetingSummary, url: string): string {
  const lines = [`✅ **회의록 작성 완료: ${summary.title}**`, url];
  if (summary.actionItems.length) lines.push(`액션 아이템 ${summary.actionItems.length}개 · 상태: 초안 (검수 후 확정해 주세요)`);
  return lines.join('\n');
}

async function readJson<T>(dir: string, name: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(path.join(dir, name), 'utf8')) as T;
  } catch {
    return undefined;
  }
}
