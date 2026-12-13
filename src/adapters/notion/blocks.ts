import type { BlockObjectRequest } from '@notionhq/client';
import { formatTimestamp } from '../../core/transcript.js';
import type { MeetingSummary, TranscriptSegment } from '../../core/types.js';

/** Notion rich_text 한 덩어리 최대 2000자 */
export const RICH_TEXT_LIMIT = 2000;
/** 요청 한 번에 붙일 수 있는 블록 수 */
export const BLOCKS_PER_REQUEST = 100;

export function chunkText(text: string, limit = RICH_TEXT_LIMIT): string[] {
  if (text.length <= limit) return [text];
  const out: string[] = [];
  for (let i = 0; i < text.length; i += limit) out.push(text.slice(i, i + limit));
  return out;
}

export function chunkArray<T>(arr: T[], size = BLOCKS_PER_REQUEST): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

const rt = (content: string) => chunkText(content).map((c) => ({ type: 'text' as const, text: { content: c } }));

const h2 = (text: string): BlockObjectRequest => ({ type: 'heading_2', heading_2: { rich_text: rt(text) } });
const h3 = (text: string): BlockObjectRequest => ({ type: 'heading_3', heading_3: { rich_text: rt(text) } });
const bullet = (text: string): BlockObjectRequest => ({
  type: 'bulleted_list_item',
  bulleted_list_item: { rich_text: rt(text) },
});
const todo = (text: string): BlockObjectRequest => ({ type: 'to_do', to_do: { rich_text: rt(text), checked: false } });
const paragraph = (text: string): BlockObjectRequest => ({ type: 'paragraph', paragraph: { rich_text: rt(text) } });
const none = (): BlockObjectRequest => paragraph('(없음)');

/** 페이지 본문(요약 부분) 블록 */
export function summaryBlocks(summary: MeetingSummary): BlockObjectRequest[] {
  const blocks: BlockObjectRequest[] = [];

  blocks.push({
    type: 'callout',
    callout: { rich_text: rt(summary.tldr.join('\n') || '(요약 없음)'), icon: { type: 'emoji', emoji: '📝' } },
  });

  blocks.push(h2('✅ 결정사항'));
  blocks.push(...(summary.decisions.length ? summary.decisions.map(bullet) : [none()]));

  blocks.push(h2('📌 액션 아이템'));
  blocks.push(
    ...(summary.actionItems.length
      ? summary.actionItems.map((a) => todo(`${a.task} — ${a.owner ?? '담당 미정'}${a.due ? ` (기한: ${a.due})` : ''}`))
      : [none()]),
  );

  blocks.push(h2('💬 논의 내용'));
  if (summary.discussions.length === 0) blocks.push(none());
  for (const d of summary.discussions) {
    blocks.push(h3(d.topic));
    blocks.push(...d.points.map(bullet));
  }

  blocks.push(h2('❓ 미결 이슈'));
  blocks.push(...(summary.openIssues.length ? summary.openIssues.map(bullet) : [none()]));

  return blocks;
}

/** 전사본: 접을 수 있는 제목 아래에 따로 append 한다 */
export function transcriptHeading(): BlockObjectRequest {
  return { type: 'heading_2', heading_2: { rich_text: rt('🎙️ 전체 전사본'), is_toggleable: true } };
}

export function transcriptBlocks(transcript: TranscriptSegment[]): BlockObjectRequest[] {
  return transcript.map((s) => paragraph(`[${formatTimestamp(s.startMs)}] ${s.speakerName}: ${s.text}`));
}
