import assert from 'node:assert/strict';
import test from 'node:test';
import { comparePeriods, diaryRows, forecastSlowdown } from './slowdown.mjs';
import { personalForecast } from './personal.mjs';

const fast = Array.from({ length: 14 }, (_, i) => i % 2 ? 60 : 240);
const slow = Array.from({ length: 14 }, (_, i) => i % 2 ? 20 : 60);

test('switch only when every compatible pair is strictly slower, including the day-15 tail', () => {
  assert.equal(comparePeriods([3, 7], [8, 15]), 'slower');
  assert.equal(comparePeriods([3, 7], [7, 15]), 'uncertain');
  assert.equal(comparePeriods([15], [2, 15]), 'notSlower');
  assert.equal(comparePeriods([15], [15]), 'notSlower');
  const history = [...fast, ...fast, ...slow];
  const fit = forecastSlowdown(history);
  assert.equal(fit.state, 'slower');
  assert.deepEqual(fit.curves.recent, personalForecast(slow, 600).curves.iidEmpirical);
  assert.deepEqual(fit.curves.all, personalForecast(history, 600).curves.iidEmpirical);
  assert.strictEqual(fit.curves.switched, fit.curves.recent);
  assert.deepEqual(fit.curves.blend, fit.curves.all.map((p, d) => (p + fit.curves.recent[d]) / 2));
  const reverse = forecastSlowdown([...slow, ...fast]);
  assert.equal(reverse.state, 'notSlower');
  assert.strictEqual(reverse.curves.switched, reverse.curves.all);
  assert.strictEqual(reverse.curves.blend, reverse.curves.all);
});

test('all-zero recent days borrow the historical model, while an unknown origin is counted with no forecast', () => {
  const stopped = forecastSlowdown([...fast, ...Array(14).fill(0)]);
  assert.equal(stopped.state, 'slower');
  assert.equal(stopped.fallback, true);
  assert.strictEqual(stopped.curves.recent, stopped.curves.all);
  const blank = forecastSlowdown([...fast, ...Array(13).fill(0), null]);
  assert.equal(blank.state, 'slower');
  assert.equal(blank.curves, null);
  const sparse = forecastSlowdown([...fast, ...Array(13).fill(null), 20]);
  assert.equal(sparse.state, 'uncertain');
  assert.strictEqual(sparse.curves.switched, sparse.curves.all);
});

test('origins use only the prefix and require full calendar follow-up even when records are missing', () => {
  const data = new Map([['p', [...fast, ...slow, ...fast, ...slow]]]);
  const changed = new Map([['p', [...fast, ...slow, ...Array(14).fill(null)]]]);
  const rows = diaryRows(data), other = diaryRows(changed);
  assert.deepEqual(rows.map(r => r.origin), [28, 42]);
  assert.equal(other.length, 1);
  assert.deepEqual(rows[0].curves, other[0].curves);
  assert.equal(rows[0].state, other[0].state);
  assert.notDeepEqual(rows[0].arrivals, other[0].arrivals);
});

test('a new term restarts the observation schedule, with previously observed days still available to the baseline', () => {
  const days = [...fast, ...slow, ...fast, ...Array(5).fill(null), ...slow, ...fast, ...slow];
  const people = new Map([['single', days]]);
  const rows = diaryRows(people, undefined, [[0, 42], [47, 89]]);
  assert.deepEqual(rows.map(r => r.origin), [28, 75]);
  assert.deepEqual(rows[1].curves.all, personalForecast(days.slice(0, 75), 600).curves.iidEmpirical);
  assert.throws(() => diaryRows(people, undefined, [[0, 45], [43, 89]]), /disjoint/);
});
