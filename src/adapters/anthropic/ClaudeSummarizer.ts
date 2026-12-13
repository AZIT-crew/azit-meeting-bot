import Anthropic from '@anthropic-ai/sdk';
import { PermanentError } from '../../infra/async.js';
import type { MeetingRecord, MeetingSummary, Summarizer, TranscriptSegment } from '../../core/types.js';
import { SUMMARY_SCHEMA, SYSTEM_PROMPT, buildUserContent } from './prompt.js';

export class ClaudeSummarizer implements Summarizer {
  private readonly client: Anthropic;

  constructor(
    apiKey: string,
    private readonly model: string,
  ) {
    this.client = new Anthropic({ apiKey });
  }

  async summarize({ record, transcript }: { record: MeetingRecord; transcript: TranscriptSegment[] }): Promise<MeetingSummary> {
    // 1시간 회의 전사본은 보통 수만 토큰 이내라 청킹 없이 한 번에 넣는다
    // 한도에는 모델이 생각하는 데 쓰는 토큰도 포함되므로 넉넉히 둔다. 값이 크면 SDK 가 스트리밍을 요구한다
    const res = await this.client.messages
      .stream({
        model: this.model,
        max_tokens: 64_000,
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content: buildUserContent(record, transcript) }],
        output_config: { format: { type: 'json_schema', schema: SUMMARY_SCHEMA } },
      })
      .finalMessage();

    const summary = parseSummary(res);
    if (record.title) summary.title = record.title;
    return summary;
  }
}

/** 잘리거나 거절된 응답은 다시 요청해도 비용만 들기 때문에 재시도하지 않고 원인을 알린다 */
export function parseSummary(res: Pick<Anthropic.Message, 'content' | 'stop_reason'>): MeetingSummary {
  if (res.stop_reason === 'max_tokens' || res.stop_reason === 'model_context_window_exceeded') {
    throw new PermanentError('회의가 너무 길어 요약이 중간에 잘렸습니다');
  }
  if (res.stop_reason === 'refusal') throw new PermanentError('Claude 가 이 내용의 요약을 거절했습니다');
  const text = res.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
  return JSON.parse(text) as MeetingSummary;
}
