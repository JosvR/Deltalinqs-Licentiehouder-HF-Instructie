import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const bank = JSON.parse(await readFile(new URL('../src/quiz.json', import.meta.url), 'utf8'));
test('acht vragen met afwisselende moeilijkheid en geldige antwoordmodellen', () => {
  assert.equal(bank.questions.length, 8);
  assert.deepEqual(new Set(bank.questions.map(q => q.type)), new Set(['single','multi','order']));
  for (const [index, q] of bank.questions.entries()) {
    assert.equal(q.id, index + 1);
    assert.equal(q.level, index % 2 ? 'Verdieping' : 'Basis');
    assert.ok(q.prompt && q.feedback && q.options.length >= 3);
    assert.equal(new Set(q.correct).size, q.correct.length);
    assert.ok(q.correct.every(answer => Number.isInteger(answer) && answer >= 0 && answer < q.options.length));
    if (q.type === 'single') assert.equal(q.correct.length, 1);
    if (q.type === 'multi') assert.ok(q.correct.length > 1 && q.correct.length < q.options.length);
    if (q.type === 'order') {
      assert.equal(q.correct.length, q.options.length);
      assert.notDeepEqual(q.correct, q.options.map((_, option) => option));
    }
  }
});
