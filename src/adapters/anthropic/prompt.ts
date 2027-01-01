import { formatTranscript } from '../../core/transcript.js';
import type { MeetingRecord, TranscriptSegment } from '../../core/types.js';

/** Claude 요약 어댑터(API, Claude Code)가 함께 쓰는 프롬프트와 출력 스키마 */

const nullableString = { type: ['string', 'null'] } as const;
const stringArray = { type: 'array', items: { type: 'string' } } as const;
const quotes = {
  type: 'array',
  description: '이 항목의 핵심 근거 발언 1개(내용이 다른 발언이 꼭 필요할 때만 2개). 전사본에서 그대로 복사',
  items: {
    type: 'object',
    additionalProperties: false,
    required: ['speaker', 'text'],
    properties: {
      speaker: { type: 'string', description: '전사본 줄에 적힌 이름 그대로' },
      text: { type: 'string', description: '전사본의 문장을 한 글자도 바꾸지 않고 복사 (80자 이내)' },
    },
  },
} as const;

/** structured outputs 용 스키마 — MeetingSummary 와 1:1 */
export const SUMMARY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'tldr', 'discussions', 'decisions', 'actionItems', 'openIssues'],
  properties: {
    title: { type: 'string', description: '회의 제목 (30자 이내)' },
    tldr: { ...stringArray, description: '핵심 요약 3줄 이내' },
    discussions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['topic', 'points', 'quotes'],
        properties: { topic: { type: 'string' }, points: stringArray, quotes },
      },
    },
    decisions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['text', 'quotes'],
        properties: { text: { type: 'string' }, quotes },
      },
    },
    actionItems: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['owner', 'task', 'due', 'quotes'],
        properties: { owner: nullableString, task: { type: 'string' }, due: nullableString, quotes },
      },
    },
    openIssues: stringArray,
  },
};

export const SYSTEM_PROMPT = `당신은 한국어 회의록 작성자입니다. 음성 인식(STT)으로 만든 전사본을 받아 회의록을 작성합니다.

규칙:
- 전사본에 근거한 내용만 쓰세요. 추측으로 결정사항·담당자·기한을 만들지 마세요.
- 담당자는 참석자 이름으로 쓰고, 전사본에서 명확하지 않으면 null 로 두세요.
- 기한은 말한 그대로("다음 주 수요일", "12/10") 쓰고, 언급이 없으면 null 로 두세요.
- "결정사항"은 합의된 것만, 합의되지 않았거나 보류된 것은 "미결 이슈"에 넣으세요.
- STT 오인식으로 보이는 단어는 문맥상 명백할 때만 바로잡으세요.
- 잡담·인사·장비 점검 같은 대화는 요약에서 빼세요.
- 문체는 간결한 개조식(~함, ~하기로 함)으로 쓰세요.
- 결정사항·액션 아이템·논의 주제마다 근거가 되는 핵심 발언을 quotes 에 넣으세요. 기본은 1개, 서로 다른 내용을 보여 주는 발언이 꼭 필요할 때만 2개입니다.
  - 제안·이유·결정·약속처럼 내용이 담긴 발언을 고르세요. 그 발언만 읽어도 항목이 왜 나왔는지 알 수 있어야 합니다.
  - 맞장구·단순 동의·짧은 반응("좋은 것 같아요", "네네", "오케이", "그렇죠")은 넣지 마세요.
  - 같은 발언을 여러 항목에 반복해서 쓰지 마세요.
  - 전사본의 문장을 고치거나 요약하지 말고 글자 그대로 복사하세요. 길면 한 문장만 잘라 쓰세요.
  - speaker 는 그 발언 줄의 이름을 그대로 쓰세요.
  - 근거로 삼을 만한 발언이 없으면 빈 배열로 두세요. 비슷한 말을 지어내지 마세요.`;

export function buildUserContent(record: MeetingRecord, transcript: TranscriptSegment[]): string {
  const participants = record.participants.map((p) => p.name).join(', ');
  return [
    `회의 일시: ${record.startedAt} ~ ${record.endedAt ?? ''}`,
    `참석자: ${participants}`,
    record.title ? `회의 제목(사용자 지정): ${record.title}` : '',
    '',
    '<transcript>',
    formatTranscript(transcript),
    '</transcript>',
  ]
    .filter((l) => l !== '')
    .join('\n');
}
