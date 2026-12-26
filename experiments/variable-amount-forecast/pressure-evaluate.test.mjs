import assert from 'node:assert/strict';
import test from 'node:test';
import { pressureRows } from './pressure-evaluate.mjs';

const diary = Array.from({ length: 126 }, (_, i) => {
  const positive = Math.floor(i / 14) % 2 ? 120 : 180;
  return [30, positive, 0, 30, positive, 0, positive][i % 7];
});

test('changing the follow-up changes only the observed answer at the forecast origin', () => {
  const origin = 84;
  const withoutStudy = [...diary.slice(0, origin), ...Array(14).fill(0), ...diary.slice(origin + 14)];
  const atOrigin = days => pressureRows(new Map([['p', days]])).find(row => row.origin === origin);
  const observed = atOrigin(diary), changed = atOrigin(withoutStudy);
  assert.ok(observed.informative > 0);
  assert.deepEqual(changed.curves, observed.curves);
  assert.deepEqual(changed.weights, observed.weights);
  assert.deepEqual(changed.state, observed.state);
  assert.notDeepEqual(changed.arrivals, observed.arrivals);
  assert.deepEqual(changed.arrivals, [15]);
});

test('adding another person cannot change the original forecasts or maturation counts', () => {
  const first = pressureRows(new Map([['p', diary]]));
  const both = pressureRows(new Map([['other', diary.toReversed()], ['p', diary]]));
  assert.ok(first.length > 1);
  assert.deepEqual(both.filter(row => row.person === 'p'), first);
  assert.equal(first[0].matured, 4);
});
