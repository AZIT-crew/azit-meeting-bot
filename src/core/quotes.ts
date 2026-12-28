import type { MeetingSummary, Quote, TranscriptSegment } from './types.js';

/** 항목 하나에 붙이는 근거 발언 최대 개수 */
const MAX_QUOTES = 2;

/** 비교할 때는 띄어쓰기와 문장부호를 무시한다 (모델이 이것만 바꿔 옮기는 경우가 많다) */
const normalize = (s: string) => s.replace(/[\s.,!?~…'"“”‘’·\-]/g, '');

/**
 * 요약이 인용한 발언이 전사본에 실제로 있는지 확인한다.
 * 있으면 그 발언의 시각을 붙이고, 없으면(모델이 바꿔 쓰거나 지어낸 경우) 뺀다.
 */
export function verifyQuotes(summary: MeetingSummary, transcript: TranscriptSegment[]): MeetingSummary {
  const check = (quotes: Quote[] | undefined): Quote[] =>
    (quotes ?? [])
      .flatMap((q) => {
        const needle = normalize(q.text);
        if (needle.length < 4) return [];
        const seg = transcript.find((s) => s.speakerName === q.speaker && normalize(s.text).includes(needle));
        return seg ? [{ speaker: q.speaker, text: q.text.trim(), startMs: seg.startMs }] : [];
      })
      .slice(0, MAX_QUOTES);

  const s = normalizeSummary(summary);
  return {
    ...s,
    decisions: s.decisions.map((d) => ({ ...d, quotes: check(d.quotes) })),
    actionItems: s.actionItems.map((a) => ({ ...a, quotes: check(a.quotes) })),
    discussions: s.discussions.map((d) => ({ ...d, quotes: check(d.quotes) })),
  };
}

/** 인용 기능 이전에 저장된 요약(결정사항이 문자열 배열)도 읽을 수 있게 맞춘다 */
export function normalizeSummary(summary: MeetingSummary): MeetingSummary {
  const decisions = summary.decisions as unknown as (string | MeetingSummary['decisions'][number])[];
  return { ...summary, decisions: decisions.map((d) => (typeof d === 'string' ? { text: d, quotes: [] } : d)) };
}
