import assert from 'node:assert/strict';
import { test } from 'node:test';
import { summaryBlocks } from '../src/adapters/notion/blocks.js';
import { normalizeSummary, verifyQuotes } from '../src/core/quotes.js';
import type { MeetingSummary } from '../src/core/types.js';

const transcript = [
  { speakerName: '한유진', startMs: 754_000, endMs: 760_000, text: '표지, 본문, 아웃트로 3종으로 가죠. 그게 제일 깔끔해요.' },
  { speakerName: '성수립', startMs: 800_000, endMs: 805_000, text: '저는 이번 주까지 브랜치 따서 해볼게요' },
  { speakerName: '한유진', startMs: 810_000, endMs: 811_000, text: '좋은 것 같아요' },
];
const base: MeetingSummary = { title: 't', tldr: [], discussions: [], decisions: [], actionItems: [], openIssues: [] };

test('인용: 띄어쓰기·문장부호만 다르면 인정하고 시각을 붙인다', () => {
  const s = verifyQuotes(
    { ...base, decisions: [{ text: '템플릿 3종', quotes: [{ speaker: '한유진', text: '표지 본문 아웃트로 3종으로 가죠' }] }] },
    transcript,
  );
  assert.deepEqual(s.decisions[0]!.quotes, [{ speaker: '한유진', text: '표지 본문 아웃트로 3종으로 가죠', startMs: 754_000 }]);
});

test('인용: 바꿔 쓰거나 다른 사람 말로 붙인 발언은 뺀다', () => {
  const s = verifyQuotes(
    {
      ...base,
      actionItems: [{
        owner: '성수립', task: '브랜치 개편', due: null,
        quotes: [
          { speaker: '성수립', text: '이번 주 안에 브랜치를 만들겠습니다' }, // 바꿔 씀
          { speaker: '한유진', text: '이번 주까지 브랜치 따서 해볼게요' }, // 화자 틀림
          { speaker: '성수립', text: '이번 주까지 브랜치 따서 해볼게요' }, // 정상
        ],
      }],
    },
    transcript,
  );
  assert.deepEqual(s.actionItems[0]!.quotes!.map((q) => q.speaker + q.startMs), ['성수립800000']);
});

test('인용: 맞장구 같은 짧은 발언과 다른 항목에 이미 쓴 발언은 뺀다', () => {
  const q = { speaker: '성수립', text: '이번 주까지 브랜치 따서 해볼게요' };
  const s = verifyQuotes(
    {
      ...base,
      decisions: [{ text: '브랜치 작업', quotes: [{ speaker: '한유진', text: '좋은 것 같아요' }, q] }],
      actionItems: [{ owner: '성수립', task: '브랜치 생성', due: null, quotes: [q] }],
    },
    transcript,
  );
  assert.deepEqual(s.decisions[0]!.quotes!.map((x) => x.text), [q.text]);
  assert.deepEqual(s.actionItems[0]!.quotes, []);
});

test('인용: 예전 형식의 요약(결정사항 문자열)도 읽는다', () => {
  const old = { ...base, decisions: ['배포는 수요일'] } as unknown as MeetingSummary;
  assert.deepEqual(normalizeSummary(old).decisions, [{ text: '배포는 수요일', quotes: [] }]);
});

test('Notion: 근거 발언은 논의 내용에만 인용 블록으로 넣는다', () => {
  const q = { speaker: '한유진', text: '표지, 본문, 아웃트로 3종으로 가죠' };
  const s = verifyQuotes(
    { ...base, discussions: [{ topic: '템플릿', points: ['3종 제안'], quotes: [q] }] },
    transcript,
  );
  // 예전 요약처럼 결정사항에 인용이 남아 있어도 페이지에는 넣지 않는다
  const blocks = summaryBlocks({ ...s, decisions: [{ text: '템플릿 3종', quotes: s.discussions[0]!.quotes }] }) as any[];
  const decision = blocks.find((b) => b.type === 'bulleted_list_item');
  assert.equal(decision.bulleted_list_item.children, undefined);
  const quotes = blocks.filter((b) => b.type === 'quote');
  assert.equal(quotes.length, 1);
  assert.equal(quotes[0].quote.rich_text.map((t: any) => t.text.content).join(''), '한유진 · 00:12:34  "표지, 본문, 아웃트로 3종으로 가죠"');
});
