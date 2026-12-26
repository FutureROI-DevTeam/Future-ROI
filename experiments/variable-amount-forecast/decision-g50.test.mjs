import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_CONFIG, completionDistributionForFrozenState } from '../../packages/prediction/dist/src/index.js';
import { recoveryQuantiles } from '../../packages/prediction/dist/src/recovery.js';

// Independent threshold oracle for integer and half-integer shapes. Multiplying
// every shape by two makes the survival product an exact ratio of integers.
function recoveryOracle(prior, restToStudy, restToRest) {
  const alpha2 = BigInt(2 * (prior + restToStudy));
  const beta2 = BigInt(2 * (prior + restToRest));
  let numerator = 1n, denominator = 1n, g50 = 0;
  for (let day = 1; day <= 512; day++) {
    const offset2 = 2n * BigInt(day - 1);
    numerator *= beta2 + offset2;
    denominator *= alpha2 + beta2 + offset2;
    if (!g50 && 2n * numerator <= denominator) g50 = day;
    if (5n * numerator <= denominator) return { g50, g80: day };
  }
  assert.fail('The finite test fixtures must reach P80 by day 512');
}

test('restart wait changes with weak evidence; integer priors agree with the product kernel', () => {
  const fixtures = [
    [0, 0, [[1, 8], [1, 4], [1, 3]]],
    [0, 3, [[10, 79], [4, 16], [3, 7]]],
    [1, 3, [[3, 8], [2, 6], [2, 5]]],
    [8, 24, [[3, 6], [3, 6], [3, 6]]],
  ];
  for (const [sd, ss, expected] of fixtures) {
    for (const [index, prior] of [0.5, 1, 2].entries()) {
      const actual = recoveryOracle(prior, sd, ss);
      assert.deepEqual([actual.g50, actual.g80], expected[index]);
      if (Number.isInteger(prior)) {
        assert.deepEqual(recoveryQuantiles(prior + sd, prior + ss), actual);
      }
    }
  }
});

test('marginal completion medians differ by two when the median coupled delay is one', () => {
  const posterior = { a: { alpha: 2, beta: 2 }, b: { alpha: 2, beta: 2 } };
  const config = { ...DEFAULT_CONFIG, horizonDays: 14 };
  // Two equal efforts still needed before today. Doing one today leaves one in the future.
  const done = completionDistributionForFrozenState(posterior, 'DONE', 1, config);
  const skip = completionDistributionForFrozenState(posterior, 'SKIPPED', 2, config);
  // By day 3 the skip scenario can cross via DD*, DSD or SDD. The shared
  // transition probabilities have E[b*a]=1/4, E[b²*(1-a)]=3/20, E[(1-b)*b*a]=1/10.
  assert.equal(skip.cdf[0], 0);
  assert.equal(skip.cdf[1], 0.25);
  assert.ok(Math.abs(skip.cdf[2] - (1 / 4 + 3 / 20 + 1 / 10)) < 1e-12);
  assert.equal(done.cdf[0], 0.5);
  assert.deepEqual([done.p50Days, skip.p50Days, recoveryOracle(2, 0, 0).g50], [1, 3, 1]);
});

function arrival(daily, target) {
  let total = 0;
  return daily.findIndex(amount => (total += amount) >= target);
}

test('the time-shift identity requires compatible effort marks and calendar phases', () => {
  // A shared sequence after restart, including unequal positive amounts.
  const shared = [3, 0, 2, 5], wait = 2;
  assert.equal(arrival([...Array(wait).fill(0), ...shared], 6) - arrival(shared, 6), wait);

  // Sunday is day zero; future study takes place only on Mondays.
  const mondayStudy = [1, 0, 0, 0, 0, 0, 0, 1];
  assert.equal(arrival([0, ...mondayStudy], 1), 1);
  assert.deepEqual([arrival([1, ...mondayStudy], 2), arrival([0, ...mondayStudy], 2)], [1, 8]);

  // Everyday execution is guaranteed, but today's 3 units and tomorrow's 1 unit differ.
  const future = [1, 1, 1, 1, 1, 1];
  assert.equal(arrival([0, ...future], 1), 1);
  assert.deepEqual([arrival([3, ...future], 6), arrival([0, ...future], 6)], [3, 6]);
});

test('a duration-specific restart distribution depends on the age of the current rest', () => {
  const restart = length => length === 1 ? 0.25 : length === 2 ? 0.5 : 0.75;
  function futureCdf(restLength, days) {
    let survival = 1;
    for (let offset = 0; offset < days; offset++) survival *= 1 - restart(restLength + offset);
    return 1 - survival;
  }
  assert.equal(futureCdf(1, 1), 0.25);
  assert.equal(futureCdf(1, 2), 0.625);
  assert.equal(futureCdf(2, 1), 0.5);
});
