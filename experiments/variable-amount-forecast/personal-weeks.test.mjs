import assert from 'node:assert/strict';
import test from 'node:test';
import { commonDates, evaluateWeeks } from './evaluate-personal-weeks.mjs';
import { paceGroup } from './evaluate-week-reinforcements.mjs';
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

test('weekly-only examples can reach the origin without teaching a 14-day arrival', () => {
  const history = Array(28).fill(30);
  const compare = days => forecastWeeks(days, 600, { compareReinforcements: true });
  assert.equal(compare(history).weekBlocks, 15);
  history[15] = null;
  const fit = compare(history);
  assert.equal(fit.blocks, 0);
  assert.ok(fit.weekBlocks > 0);
  assert.deepEqual(fit.separated.cdf, fit.neighbor.cdf);
  assert.deepEqual(fit.combined.cdf, fit.recent.cdf);
  assert.deepEqual(fit.anchored, fit.recent);
  assert.equal(compare(Array(14).fill(0)).reason, 'NO_OBSERVED_AMOUNT');
});

test('when no training examples exist each candidate uses its own weekly anchor', () => {
  const history = Array.from({ length: 42 }, (_, i) => i % 7 === 0 ? null : i > 20 ? 120 : 0);
  const fit = forecastWeeks(history, 600, { compareReinforcements: true });
  assert.equal(fit.weekBlocks, 0);
  assert.notEqual(fit.recent.minutes, fit.base.minutes);
  assert.deepEqual(fit.combined, fit.recent);
  assert.deepEqual(fit.separated, fit.base);
});

test('pace groups use observed minutes, explicit zero and minimum coverage in both windows', () => {
  const before = Array(28).fill(60);
  assert.equal(paceGroup([...before, ...Array(14).fill(45)]), 'slower');
  assert.equal(paceGroup([...before, ...Array(14).fill(75)]), 'faster');
  assert.equal(paceGroup([...before, ...Array(7).fill(0), ...Array(7).fill(120)]), 'stable');
  assert.equal(paceGroup([...before, ...Array(5).fill(null), ...Array(9).fill(45)]), 'insufficient');
  assert.equal(paceGroup([...Array(28).fill(0), ...Array(14).fill(60)]), 'insufficient');
});

test('paired P80 counts use individual dates, explicit non-issuance and possible arrivals', () => {
  const row = (a, b, arrivals) => ({ forecast: { a: { cdf: a }, b: { cdf: b } }, arrivals });
  const rows = [row([0.8, 1], [0, 1], [1, 2]), row([0, 0.8], [0, 0], [1]),
    row([0, 0], [0, 0.8], [2]), row([0, 0], [0, 0], [3])];
  assert.deepEqual(commonDates(rows, 'a', 'b'), { both: 1, referenceOnly: 1, modelOnly: 1, neither: 1,
    referenceHits: [0, 1], modelHits: [1, 1] });
});
