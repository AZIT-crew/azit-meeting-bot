import Anthropic from '@anthropic-ai/sdk';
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
    const res = await this.client.messages.create({
      model: this.model,
      max_tokens: 8000,
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: buildUserContent(record, transcript) }],
      output_config: { format: { type: 'json_schema', schema: SUMMARY_SCHEMA } },
    });

    const text = res.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
    const summary = JSON.parse(text) as MeetingSummary;
    if (record.title) summary.title = record.title;
    return summary;
  }
}
