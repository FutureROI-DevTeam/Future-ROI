import assert from 'node:assert/strict';
import test from 'node:test';
import { donorExamples, evaluateDirect } from './direct-diaries.mjs';

const active = n => Array.from({ length: n }, (_, i) => i % 2 === 0 ? 240 : 60);

test('donors have equal total weight per person and never use days after day 91', () => {
  const full = active(154);
  const short = full.map((v, i) => i < 30 ? v : null);
  const diaries = new Map([['full', full], ['short', short]]);
  const examples = donorExamples(diaries);
  for (const person of diaries.keys()) {
    assert.equal(examples.filter(e => e.person === person).reduce((w, e) => w + e.weight, 0), 1);
  }
  assert.equal(examples.length, 6);
  assert.deepEqual(examples, donorExamples(new Map([['full', [...full.slice(0, 91), ...Array(63).fill(null)]],
    ['short', short]])));
});

test('within-study evaluation excludes all donor origins from the tested participant', () => {
  const diary = new Map([['test', active(35)]]);
  const example = (person, day) => ({ person, x: 4, arrivals: [day], weight: 1 });
  const other = [example('other', 14)];
  const contaminated = [...other, example('test', 1), example('test', 1)];
  const excluded = evaluateDirect(diary, 21, contaminated, true);
  const clean = evaluateDirect(diary, 21, other);
  assert.deepEqual(excluded.models, clean.models);
  assert.deepEqual(excluded.contrasts, clean.contrasts);
  assert.deepEqual(excluded.poolingCheck, clean.poolingCheck);
  assert.notDeepEqual(excluded.models.direct.rps, evaluateDirect(diary, 21, contaminated).models.direct.rps);
});
