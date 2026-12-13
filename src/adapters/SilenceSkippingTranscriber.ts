import { readFile } from 'node:fs/promises';
import type { Transcriber } from '../core/types.js';
import { loudestWindowDb } from '../infra/wav.js';

/**
 * 거의 무음인 발화는 STT 를 부르지 않고 빈 문자열로 처리한다.
 * Whisper 계열은 무음에서 "감사합니다"나 힌트로 준 이름을 지어내기 때문이다.
 * 원본 WAV 는 그대로 남으므로 기준을 바꿔 `npm run reprocess -- <회의> --force` 로 되살릴 수 있다.
 */
export class SilenceSkippingTranscriber implements Transcriber {
  constructor(
    private readonly inner: Transcriber,
    private readonly minSpeechDb: number,
  ) {}

  async transcribe(wavPath: string): Promise<string> {
    const db = loudestWindowDb(await readFile(wavPath));
    if (db < this.minSpeechDb) {
      console.log(`[stt] 소리가 너무 작아 건너뜀 (${db.toFixed(1)}dB < ${this.minSpeechDb}dB): ${wavPath}`);
      return '';
    }
    return this.inner.transcribe(wavPath);
  }
}
