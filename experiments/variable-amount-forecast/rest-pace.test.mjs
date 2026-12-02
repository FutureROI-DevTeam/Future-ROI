import assert from 'node:assert/strict';
import test from 'node:test';
import { HORIZON } from './forecast.mjs';
import { irregularGaps, restPaceForecast } from './rest-pace.mjs';

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10,
  'Expected ' + expected + ', got ' + actual);

test('gaps require six complete intervals and use interpolated quartiles including zero-length gaps', () => {
  const diary = gaps => [60, ...gaps.flatMap(n => [...Array(n).fill(0), 60])];
  assert.equal(irregularGaps(diary([0, 1, 1, 3, 3, 5])), true);
  assert.equal(irregularGaps(diary([0, 1, 1, 2, 3, 5])), false);
  assert.equal(irregularGaps(diary([0, 0, 0, 4, 4, 4])), true);
  assert.equal(irregularGaps([...diary([0, 0, 0]), null, ...diary([4, 4])]), false);
  assert.equal(irregularGaps([0, 0, ...diary([0, 0, 4, 4, 4]), 0, 0, 0]), false);
});

test('a fixed pooled rate, weighted by calendar age, gives the exact geometric CDF for one session', () => {
  const history = [60, ...Array(13).fill(null), 0];
  const p = (1 + 0.5) / (2 + 0.5 + 1);
  const prediction = restPaceForecast(history, 60);
  assert.equal(prediction.weighted.cdf.length, HORIZON);
  for (const [i, prob] of prediction.weighted.cdf.entries()) near(prob, 1 - (1 - p) ** (i + 1));
});

test('state transitions and weighted amount draws match exact enumeration of small future diaries', () => {
  const history = [60, 0, 0, 120, null, 0, 0, 60, 0];
  const w = i => 2 ** ((i - 8) / 14);
  const active = w(0) + w(3) + w(7);
  const p = (1 + active) / (2 + active + w(1) + w(2) + w(5) + w(6) + w(8));
  const rates = [4 * p / (4 + w(1) + w(8)), 4 * p / (4 + w(2)),
    (4 * p + w(3) + w(7)) / (4 + w(3) + w(7))];
  const short = (w(0) + w(7)) / active;
  const forecast = restPaceForecast(history, 180);
  for (const [name, probabilities] of [['weighted', [p, p, p]], ['streak', rates]]) {
    function enumerate(days, state, minutes) {
      if (minutes >= 180) return 1;
      if (!days) return 0;
      const next = probabilities[state];
      return (1 - next) * enumerate(days - 1, Math.min(2, state + 1), minutes) +
        next * (short * enumerate(days - 1, 0, minutes + 60) +
          (1 - short) * enumerate(days - 1, 0, minutes + 120));
    }
    for (let day = 1; day <= 5; day++) near(forecast[name].cdf[day - 1], enumerate(day, 1, 0));
    assert.ok(forecast[name].cdf.every((v, i, xs) => v >= 0 && v <= 1 && (!i || v >= xs[i - 1] - 1e-12)));
  }
});

test('a zero after missing uses the pooled rate until the next rest establishes a known long streak', () => {
  const history = [60, 0, 0, 60, null, 0];
  const w = i => 2 ** ((i - 5) / 14);
  const p = (1 + w(0) + w(3)) / (2 + w(0) + w(1) + w(2) + w(3) + w(5));
  const afterLong = (4 * p + w(3)) / (4 + w(3));
  const prediction = restPaceForecast(history, 60);
  near(prediction.streak.cdf[0], p);
  near(prediction.streak.cdf[1], p + (1 - p) * afterLong);
});

test('unknown origins, no positive amount, invalid inputs, and an unreachable target', () => {
  assert.deepEqual(restPaceForecast([60, null], 10), { reason: 'UNKNOWN_ORIGIN' });
  assert.deepEqual(restPaceForecast([null, 0], 10), { reason: 'NO_OBSERVED_AMOUNT' });
  assert.throws(() => restPaceForecast([60, -1], 10));
  assert.throws(() => restPaceForecast([60], 0));
  const result = restPaceForecast([1], HORIZON + 1);
  assert.deepEqual(result.weighted.cdf, Array(HORIZON).fill(0));
  assert.deepEqual(result.streak.cdf, result.weighted.cdf);
});
