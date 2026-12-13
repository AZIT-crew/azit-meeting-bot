import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CorrectingTranscriber, parseCorrections } from '../src/adapters/CorrectingTranscriber.js';

test('표기 교정: 조사가 붙거나 여러 번 나와도 바꾼다', async () => {
  const inner = { transcribe: async () => '콜리랑 예린은, 예린 씨가 리우스' };
  const t = new CorrectingTranscriber(inner, parseCorrections(' 예린=에린, 리우스 = 릴스,'));
  assert.equal(await t.transcribe('a.wav'), '콜리랑 에린은, 에린 씨가 릴스');
});

test('표기 교정: 설정이 없으면 그대로 두고, 형식이 틀리면 알려준다', () => {
  assert.deepEqual(parseCorrections(undefined), []);
  assert.throws(() => parseCorrections('예린'), /STT_CORRECTIONS 형식/);
});
