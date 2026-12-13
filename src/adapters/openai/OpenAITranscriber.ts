import { createReadStream } from 'node:fs';
import OpenAI from 'openai';
import type { Transcriber } from '../../core/types.js';

/**
 * OpenAI STT 어댑터. 모델은 STT_MODEL 로 바꿀 수 있다.
 * - gpt-4o-transcribe: 정확도 우선 (기본값)
 * - gpt-4o-mini-transcribe: 저렴
 * - whisper-1: 구형, 무음 환각이 더 잦음
 * Clova 등으로 바꾸려면 Transcriber 만 새로 구현하면 된다.
 */
export class OpenAITranscriber implements Transcriber {
  private readonly client: OpenAI;

  constructor(
    apiKey: string,
    private readonly model: string,
    /** 고유명사·용어 힌트 (팀 이름, 서비스명 등) */
    private readonly vocabularyHint?: string,
  ) {
    this.client = new OpenAI({ apiKey });
  }

  async transcribe(wavPath: string): Promise<string> {
    const res = await this.client.audio.transcriptions.create({
      file: createReadStream(wavPath),
      model: this.model,
      language: 'ko',
      ...(this.vocabularyHint ? { prompt: this.vocabularyHint } : {}),
    });
    return res.text.trim();
  }
}
