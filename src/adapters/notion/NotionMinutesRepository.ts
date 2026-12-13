import { Client, isFullDataSource, isFullPage } from '@notionhq/client';
import type { MeetingRecord, MeetingSummary, MinutesRepository, TranscriptSegment } from '../../core/types.js';
import { chunkArray, summaryBlocks, transcriptBlocks, transcriptHeading } from './blocks.js';

/**
 * 회의록 DB 에 페이지를 하나씩 쌓는다.
 * DB 속성(있으면 채우고, 없으면 건너뜀):
 *   - title 타입 속성 (이름 무관, 자동 탐지)
 *   - "날짜"   : date
 *   - "참석자" : multi_select
 *   - "상태"   : select  → 항상 "초안" 으로 생성, 사람이 검수 후 "확정"
 */
export class NotionMinutesRepository implements MinutesRepository {
  private readonly client: Client;
  private schema?: { dataSourceId: string; titleProp: string; props: Record<string, string> };

  constructor(
    token: string,
    private readonly databaseId: string,
  ) {
    this.client = new Client({ auth: token });
  }

  /** DB ID 로 data source 와 속성 스키마를 찾아 캐시 (Notion API 2025-09-03 구조) */
  private async loadSchema() {
    if (this.schema) return this.schema;
    const db = await this.client.databases.retrieve({ database_id: this.databaseId });
    const dsRef = 'data_sources' in db ? db.data_sources[0] : undefined;
    if (!dsRef) throw new Error('Notion DB 에 data source 가 없습니다. 통합(Integration)을 DB 에 연결했는지 확인하세요.');
    const ds = await this.client.dataSources.retrieve({ data_source_id: dsRef.id });
    if (!isFullDataSource(ds)) throw new Error('Notion data source 정보를 읽을 수 없습니다');

    const props: Record<string, string> = {};
    let titleProp = '';
    for (const [name, p] of Object.entries(ds.properties)) {
      props[name] = p.type;
      if (p.type === 'title') titleProp = name;
    }
    this.schema = { dataSourceId: ds.id, titleProp, props };
    return this.schema;
  }

  async save({
    record,
    summary,
    transcript,
  }: {
    record: MeetingRecord;
    summary: MeetingSummary;
    transcript: TranscriptSegment[];
  }): Promise<string> {
    const { dataSourceId, titleProp, props } = await this.loadSchema();

    const properties: Record<string, any> = {
      [titleProp]: { title: [{ type: 'text', text: { content: summary.title.slice(0, 200) } }] },
    };
    if (props['날짜'] === 'date') {
      properties['날짜'] = { date: { start: record.startedAt, ...(record.endedAt ? { end: record.endedAt } : {}) } };
    }
    if (props['참석자'] === 'multi_select') {
      // multi_select 옵션 이름에는 쉼표를 쓸 수 없다
      properties['참석자'] = { multi_select: record.participants.map((p) => ({ name: p.name.replaceAll(',', ' ') })) };
    }
    if (props['상태'] === 'select') properties['상태'] = { select: { name: '초안' } };

    const [first = [], ...rest] = chunkArray(summaryBlocks(summary));

    const page = await this.client.pages.create({
      parent: { type: 'data_source_id', data_source_id: dataSourceId },
      icon: { type: 'emoji', emoji: '🗒️' },
      properties,
      children: first,
    });
    try {
      await this.appendBody(page.id, rest, transcript);
    } catch (err) {
      // 본문이 빠진 페이지가 남으면 재시도할 때마다 중복되므로 휴지통으로 보낸다
      await this.client.pages.update({ page_id: page.id, in_trash: true }).catch(() => {});
      throw err;
    }

    return isFullPage(page) ? page.url : `https://www.notion.so/${page.id.replaceAll('-', '')}`;
  }

  private async appendBody(pageId: string, rest: ReturnType<typeof summaryBlocks>[], transcript: TranscriptSegment[]): Promise<void> {
    for (const batch of rest) await this.client.blocks.children.append({ block_id: pageId, children: batch });

    // 접을 수 있는 제목을 붙이고, 그 아래에 전사본을 100블록씩 넣는다
    const heading = await this.client.blocks.children.append({ block_id: pageId, children: [transcriptHeading()] });
    const toggleId = heading.results[0]?.id;
    if (toggleId) {
      for (const batch of chunkArray(transcriptBlocks(transcript))) {
        await this.client.blocks.children.append({ block_id: toggleId, children: batch });
      }
    }
  }
}
