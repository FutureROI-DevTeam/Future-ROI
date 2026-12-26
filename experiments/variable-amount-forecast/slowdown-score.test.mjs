import assert from 'node:assert/strict';
import test from 'node:test';
import { summarizeSlowdown } from './slowdown-score.mjs';

const cdf = day => Array.from({ length: 14 }, (_, i) => Number(i + 1 >= day));
const curves = (all, recent, switched) => ({ all: cdf(all), recent: cdf(recent), switched: cdf(switched) });
const row = (person, origin, curves, arrivals) => ({ person, origin, state: 'slower', curves, arrivals });
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8);

test('adding the exploratory blend preserves primary contrasts and evaluates the quantile of the CDF mixture', () => {
  const value = row('a', 28, curves(2, 8, 8), [6]);
  value.curves.blend = value.curves.all.map((p, d) => (p + value.curves.recent[d]) / 2);
  const fixed = summarizeSlowdown([value]);
  const extended = summarizeSlowdown([value], true);
  assert.deepEqual(extended.contrasts['switched-all'], fixed.contrasts['switched-all']);
  assert.deepEqual(extended.contrasts['blend-all'].deltaLateDays, [2, 2]);
  assert.deepEqual(extended.contrasts['blend-switched'].deltaPinball, [0, 0]);
});

test('independent first origins have correctly oriented losses, paired coverage and participant intervals', () => {
  const result = summarizeSlowdown([
    row('A', 28, curves(2, 3, 3), [3]),
    row('B', 42, curves(4, 3, 3), [3]),
  ]);
  assert.equal(result.models.switched.p80.finitePeople, 2);
  assert.deepEqual(result.models.switched.p80.wilson95, [0.34238023, 1]);
  assert.deepEqual(result.models.all.earlyDays, [0.5, 0.5]);
  assert.deepEqual(result.models.all.lateDays, [0.5, 0.5]);
  assert.deepEqual(result.models.switched.pinball, [0, 0]);
  const gain = result.contrasts['switched-all'];
  assert.deepEqual(gain.deltaEarlyDays, [-0.5, -0.5]);
  assert.deepEqual(gain.deltaPinball, [-0.5, -0.5]);
  assert.deepEqual(gain.pinballBootstrap95, [-0.8, -0.2]);
  for (const endpoint of gain.deltaRps) close(endpoint, -1 / 14);
  assert.equal(gain.shared.meanDayDifference, 0);
  assert.deepEqual(gain.shared.hitDifference, [1, 1]);
  assert.deepEqual(result.contrasts['switched-recent'].deltaPinball, [0, 0]);
});

test('one person with three origins receives the same weight as one person with one origin', () => {
  const a = [28, 42, 56].map(o => row('A', o, curves(2, 3, 3), [3]));
  const b = row('B', 28, curves(4, 3, 3), [3]);
  const panel = summarizeSlowdown([...a, b]);
  assert.equal(panel.occurrences, 4);
  assert.equal(panel.scoredPeople, 2);
  const baseline = panel.models.all.p80;
  assert.deepEqual(baseline.hits, [1, 1]);
  assert.deepEqual(baseline.fraction, [0.25, 0.25]);
  assert.deepEqual(baseline.personWeightedFraction, [0.5, 0.5]);
  assert.equal(baseline.wilson95, null);
  const gain = panel.contrasts['recent-all'];
  for (const endpoint of gain.deltaPinball) close(endpoint, -0.5);
  assert.deepEqual(gain.shared.hitDifference, [3, 3]);
  assert.deepEqual(gain.shared.hitRateDifference, [0.5, 0.5]);
  assert.equal(gain.shared.meanDayDifference, 0);
  const one = summarizeSlowdown(a);
  assert.equal(one.contrasts['switched-all'].shared.people, 1);
  assert.equal(one.contrasts['switched-all'].shared.occurrences, 3);
  assert.equal(one.contrasts['switched-all'].pinballBootstrap95, null);
  assert.equal(one.contrasts['switched-all'].earlyBootstrap95, null);
  assert.equal(one.models.all.p80.wilson95, null);
});

test('unknown origins remain in issuance denominators; a nonfinite P80 with a curve receives day 15', () => {
  const result = summarizeSlowdown([
    row('A', 28, curves(15, 5, 5), [15]),
    row('A', 42, null, [15]),
    row('B', 28, curves(5, 5, 5), [5]),
  ]);
  assert.equal(result.unknownOrigin, 1);
  assert.equal(result.scored, 2);
  const model = result.models.all;
  assert.equal(model.p80.denominator, 3);
  assert.equal(model.p80.denominatorPeople, 2);
  assert.equal(model.p80.finitePeople, 1);
  close(model.p80.finiteRate, 1 / 3);
  assert.equal(model.p80.personWeightedFiniteRate, 0.5);
  assert.deepEqual(model.pinball, [0, 0]);
  assert.deepEqual(result.contrasts['switched-all'].deltaEarlyDays, [5, 5]);
  assert.deepEqual(result.contrasts['switched-all'].deltaPinball, [4, 4]);
  assert.equal(result.contrasts['switched-all'].shared.occurrences, 1);
});

test('same feasible day is used for both models under censoring, including the day-15 tail', () => {
  const result = summarizeSlowdown([row('A', 28, curves(3, 5, 5), [1, 5, 15])]);
  const gain = result.contrasts['switched-all'];
  assert.deepEqual(result.models.switched.p80.hits, [0, 1]);
  assert.deepEqual(result.models.all.p80.hits, [0, 1]);
  assert.deepEqual(gain.shared.hitDifference, [0, 1]);
  assert.deepEqual(gain.deltaEarlyDays, [-2, 0]);
  assert.deepEqual(gain.deltaLateDays, [0, 2]);
  close(gain.deltaPinball[0], -1.6);
  close(gain.deltaPinball[1], 0.4);
  assert.equal(gain.shared.meanDayDifference, 2);
});

test('empty and duplicate participant origins cannot create spurious evidence', () => {
  const empty = summarizeSlowdown([]);
  assert.equal(empty.scoredPeople, 0);
  assert.equal(empty.models.all.p80.finiteRate, null);
  assert.deepEqual(empty.models.switched.pinball, [null, null]);
  assert.equal(empty.contrasts['switched-recent'].shared.meanDayDifference, null);
  const example = row('A', 28, null, [15]);
  assert.throws(() => summarizeSlowdown([example, example]), /Duplicate participant origin/);
});
