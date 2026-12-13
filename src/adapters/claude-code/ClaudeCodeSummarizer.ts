import { tmpdir } from 'node:os';
import type { MeetingRecord, MeetingSummary, Summarizer, TranscriptSegment } from '../../core/types.js';
import { runCommand } from '../../infra/runCommand.js';
import { SUMMARY_SCHEMA, SYSTEM_PROMPT, buildUserContent } from '../anthropic/prompt.js';

/**
 * 로그인된 Claude Code(`claude -p`)로 요약하는 어댑터.
 * 구독은 개인의 일반적인 사용이 기준이므로 혼자 하는 테스트용이다. 팀에서 쓸 때는 API 키 방식(ClaudeSummarizer)을 쓴다.
 */
export class ClaudeCodeSummarizer implements Summarizer {
  constructor(
    private readonly bin: string,
    private readonly model: string,
  ) {}

  async summarize({ record, transcript }: { record: MeetingRecord; transcript: TranscriptSegment[] }): Promise<MeetingSummary> {
    const stdout = await runCommand(
      this.bin,
      [
        '--print',
        '--model', this.model,
        '--output-format', 'json',
        '--json-schema', JSON.stringify(SUMMARY_SCHEMA),
        '--system-prompt', SYSTEM_PROMPT,
        // 전사본에 섞인 문장이 명령으로 실행될 여지가 없도록 도구·MCP·스킬·개인 설정을 모두 끈다
        '--tools', '',
        '--strict-mcp-config',
        '--disable-slash-commands',
        '--setting-sources', '',
        '--no-session-persistence',
      ],
      // 이 프로젝트의 CLAUDE.md 를 읽지 않도록 다른 폴더에서 실행한다
      { stdin: buildUserContent(record, transcript), cwd: tmpdir(), timeoutMs: 10 * 60_000 },
    );

    const res = JSON.parse(stdout) as { is_error?: boolean; result?: string; structured_output?: MeetingSummary };
    if (res.is_error || !res.structured_output) {
      throw new Error(`Claude Code 요약 실패: ${res.result || '구조화된 결과가 없습니다'}`);
    }
    const summary = res.structured_output;
    if (record.title) summary.title = record.title;
    return summary;
  }
}
