import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateLog, logOrigins } from './direct-logs-evaluate.mjs';

const diary = Array.from({ length: 63 }, (_, i) => i % 2 ? 30 : 150);

test('the first eligible origin uses its prefix only and later outcomes do not overlap', () => {
  const delayed = diary.slice();
  delayed[20] = null;
  assert.deepEqual(logOrigins(delayed), [22, 36]);
  const changed = [...delayed.slice(0, 22), ...Array(41).fill(null)];
  assert.equal(logOrigins(changed)[0], 22);
  assert.deepEqual(logOrigins(diary.slice(0, 34)), []);
});

test('repeated observations count as one person and a beyond-horizon date is retained', () => {
  const result = evaluateLog(diary, () => ({ direct: Array(14).fill(0) }));
  assert.equal(result.people, 1);
  assert.equal(result.origins, 3);
  assert.equal(result.first.direct, null);
  assert.equal(result.issued.direct.finite, 0);
  assert.ok(result.deltaLateDays[0] > 0);
  assert.deepEqual(result.deltaPinball.slice(1), result.deltaPinball.slice(0, 1));
});
