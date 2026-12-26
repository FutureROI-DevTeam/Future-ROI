import assert from 'node:assert/strict';
import test from 'node:test';
import { blockForecast } from './decision-block.mjs';
import { personalForecast } from './personal.mjs';
import { processes, syntheticDiaries } from './decision-synthetic.mjs';

const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10);
const busy = [115, 115, 115, 115, 115, 0, 0];
const quiet = [35, 0, 0, 0, 0, 0, 0];

test('independent week draws assign 25% to two quiet weeks even under strict alternation', () => {
  const alternating = [busy, quiet, busy, quiet].flat();
  for (const [remaining, fixed] of [[600, null], [180, 30]]) {
    const { blocks, curves } = blockForecast(alternating, remaining, fixed);
    assert.equal(blocks, 4);
    assert.equal(curves.paired.at(-1), 0.75);
    assert.equal(curves.repeat.at(-1), 0);
    const actual = [...busy, ...quiet].reduce((s, x) => s + (x > 0 ? fixed ?? x : 0), 0);
    assert.ok(actual >= remaining);
  }
});

test('one complete week is the only empirical path; incomplete weeks stay excluded', () => {
  const incomplete = [null, 360, 0, 0, 0, 0, 0], complete = [300, 0, 0, 0, 0, 0, 0];
  // Place the incomplete weeks on both sides of the last fully recorded week.
  const { blocks, curves } = blockForecast([incomplete, incomplete, complete, incomplete].flat(), 600);
  assert.equal(blocks, 1);
  assert.deepEqual(curves.paired, [...Array(7).fill(0), ...Array(7).fill(1)]);
  assert.deepEqual(curves.paired, curves.repeat);
  assert.deepEqual(curves.paired, curves.independentAmounts);
  assert.ok(curves.independentDays.at(-1) < 1);
});

test('time/amount dependence and temporal dependence change separate first-day probabilities', () => {
  const h = [120, 0, 0, 0, 0, 0, 0, 0, 240, 0, 0, 0, 0, 0];
  const actual = blockForecast(h, 180).curves;
  close(actual.paired[0], 0);
  close(actual.independentAmounts[0], 0.25);
  close(actual.independentDays[0], 1 / 14);
  const plan = blockForecast(h, 30, 30).curves;
  assert.deepEqual(plan.paired, plan.independentAmounts);
  close(plan.paired[0], 0.5);
});

test('missing weeks fall back to the same personal iid forecast without converting unknown to zero', () => {
  const h = Array(4).fill([null, 100, 0, 75, 0, 0, 0]).flat();
  for (const fixed of [null, 30]) {
    const { blocks, curves } = blockForecast(h, 180, fixed);
    const history = h.map(x => x > 0 ? fixed ?? x : x);
    const expected = personalForecast(history, 180).curves.iidEmpirical;
    assert.equal(blocks, 0);
    for (const cdf of Object.values(curves)) assert.deepEqual(cdf, expected);
  }
  assert.equal(blockForecast([...h.slice(1), null], 180).reason, 'UNKNOWN_ORIGIN');
  assert.equal(blockForecast(Array(28).fill(0), 180).reason, 'NO_OBSERVED_AMOUNT');
});

test('a complete rest-only week discards positive minutes in incomplete weeks', () => {
  const h = [Array(7).fill(0), [null, 120, 120, 120, 120, 120, 120]].flat();
  const { blocks, curves } = blockForecast(h, 120);
  assert.equal(blocks, 1);
  for (const cdf of Object.values(curves)) assert.deepEqual(cdf, Array(14).fill(0));
});

test('synthetic cohorts reproduce the seeded data and reveal future truth without enriching history', () => {
  for (const scenario of Object.keys(processes)) {
    const { observed, oracle } = syntheticDiaries(scenario);
    assert.equal(observed.size, 128);
    assert.deepEqual(observed, syntheticDiaries(scenario).observed);
    let changed = 0;
    for (const [id, days] of observed) {
      assert.equal(days.length, 42);
      assert.deepEqual(days.slice(0, 28), oracle.get(id).slice(0, 28));
      for (const [i, x] of days.slice(28).entries()) {
        assert.notEqual(oracle.get(id)[i + 28], null);
        if (x === null) changed++;
        else assert.equal(x, oracle.get(id)[i + 28]);
      }
    }
    assert.equal(changed > 0, scenario === 'restMissing');
  }
});
