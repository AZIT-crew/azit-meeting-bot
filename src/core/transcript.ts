import type { TranscriptSegment } from './types.js';

/**
 * 무음·잡음 구간에서 Whisper 계열 모델이 자주 지어내는 한국어 문장들.
 * 짧은 발화가 이 문구뿐이면 버린다. 실제 회의에서 보이는 걸 계속 추가하면 된다.
 */
const HALLUCINATION_PATTERNS: RegExp[] = [
  /시청해\s*주셔서\s*감사합니다/,
  /구독(과|하고)?\s*좋아요/,
  /MBC\s*뉴스/,
  /다음\s*영상에서\s*만나요/,
  /자막\s*(제공|by)/i,
  /^\s*[.…!?]+\s*$/,
];

export function isLikelyHallucination(text: string, durationMs: number): boolean {
  const t = text.trim();
  if (t.length === 0) return true;
  // 길게 말한 발화에 우연히 섞인 경우는 살린다
  if (durationMs > 4000 && t.length > 25) return false;
  return HALLUCINATION_PATTERNS.some((p) => p.test(t));
}

/**
 * 같은 화자가 짧은 간격으로 이어 말한 발화를 한 줄로 합친다.
 * 입력은 startMs 오름차순이어야 한다.
 */
export function mergeSegments(segments: TranscriptSegment[], maxGapMs = 3000): TranscriptSegment[] {
  const out: TranscriptSegment[] = [];
  for (const seg of segments) {
    const prev = out[out.length - 1];
    if (prev && prev.speakerName === seg.speakerName && seg.startMs - prev.endMs <= maxGapMs) {
      prev.text = `${prev.text} ${seg.text}`.trim();
      prev.endMs = Math.max(prev.endMs, seg.endMs);
    } else {
      out.push({ ...seg });
    }
  }
  return out;
}

export function formatTimestamp(ms: number): string {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(h)}:${p(m)}:${p(s)}`;
}

export function formatTranscript(segments: TranscriptSegment[]): string {
  return segments.map((s) => `[${formatTimestamp(s.startMs)}] ${s.speakerName}: ${s.text}`).join('\n');
}
