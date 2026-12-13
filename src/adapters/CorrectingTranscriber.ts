import type { Transcriber } from '../core/types.js';

export type Correction = readonly [wrong: string, right: string];

/** `예린=에린, 리우스=릴스` 형식을 파싱한다 */
export function parseCorrections(raw: string | undefined): Correction[] {
  return (raw ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      const [wrong, right, ...rest] = item.split('=').map((s) => s.trim());
      if (!wrong || !right || rest.length) throw new Error(`환경변수 STT_CORRECTIONS 형식이 잘못됐습니다: "${item}" (예: 예린=에린)`);
      return [wrong, right] as const;
    });
}

/** 어떤 STT 를 쓰든 결과에서 자주 틀리는 단어를 정해진 표기로 바꾼다 */
export class CorrectingTranscriber implements Transcriber {
  constructor(
    private readonly inner: Transcriber,
    private readonly corrections: Correction[],
  ) {}

  async transcribe(wavPath: string): Promise<string> {
    const text = await this.inner.transcribe(wavPath);
    return this.corrections.reduce((t, [wrong, right]) => t.replaceAll(wrong, () => right), text);
  }
}
