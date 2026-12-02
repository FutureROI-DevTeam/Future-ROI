import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateWeeks } from './evaluate-personal-weeks.mjs';
import { forecastWeeks, recentReference, variability } from './personal-weeks.mjs';

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9,
  'Expected ' + expected + ', got ' + actual);

test('amount variation ignores rests and unknowns and requires enough positive days', () => {
  assert.equal(variability([10, 10, 10, 20, 20, 20, 0, null]), 'high');
  assert.equal(variability([10, 10, 10, 19, 19, 19, 0, null]), 'lower');
  assert.equal(variability([10, 10, 10, 20, 20, 0, null]), 'insufficient');
});

test('every historically complete 14-day outcome ends by the origin; 28 days supply at most 8 examples', () => {
  const h = Array.from({ length: 28 }, (_, i) => i % 2 ? 60 : 120);
  const fit = forecastWeeks(h, 600);
  assert.equal(fit.blocks, 8);
  assert.deepEqual(fit.pooled, fit.neighbor);
  h[15] = null;
  const missing = forecastWeeks(h, 600);
  assert.equal(missing.blocks, 0);
  assert.deepEqual(missing.base, missing.neighbor);
  h[27] = null;
  assert.equal(forecastWeeks(h, 600).reason, 'UNKNOWN_ORIGIN');
});

test('weekly phase retrieves the repeated weekly path, including zero days', () => {
  const h = Array.from({ length: 84 }, (_, i) => i % 7 === 0 ? 300 : 0);
  const fit = forecastWeeks(h, 300);
  assert.equal(fit.blocks, 64);
  // More than eight equally similar same-phase weeks all reach the target on day one.
  near(fit.neighbor.cdf[0], (4 * fit.base.cdf[0] + 8) / 12);
  near(fit.neighbor.minutes, 300);
  assert.ok(fit.neighbor.cdf[0] > fit.pooled.cdf[0]);
  assert.ok(fit.neighbor.cdf.every((p, i, c) => p >= 0 && p <= 1 + 1e-10 && (!i || p >= c[i - 1] - 1e-10)));
});

test('recent median discards incomplete weeks and averages the two middle complete totals', () => {
  const weeks = [10, 20, 100, 200].flatMap(value => Array(7).fill(value));
  const base = forecastWeeks(weeks, 600).base;
  assert.equal(recentReference(weeks, 600, base).minutes, 420);
  weeks[0] = null;
  assert.equal(recentReference(weeks, 600, base).minutes, 700);
});

test('missing future outcomes give paired bounds and cannot influence the fitted forecasts', () => {
  const h = Array.from({ length: 84 }, (_, i) => i % 4 ? 15 : 180);
  const score = future => evaluateWeeks([[...h, ...future]], 84, 84, 180).all;
  const done = score(Array(14).fill(180)), blank = score(Array(14).fill(null));
  assert.equal(blank.issued, 1);
  assert.equal(blank.fullyObservedWeek, 0);
  assert.equal(blank.metrics.neighbor.weekMaeMinutes, null);
  assert.equal(blank.metrics.neighbor.p80Dates, done.metrics.neighbor.p80Dates);
  assert.deepEqual(blank.metrics.neighbor.hits, [0, 1]);
  const [lo, hi] = blank.comparisons['neighbor-base'].deltaRps;
  const [known] = done.comparisons['neighbor-base'].deltaRps;
  assert.ok(lo <= known && known <= hi);
  assert.throws(() => evaluateWeeks([h], 84, 84, 180), /calendar/);
});
