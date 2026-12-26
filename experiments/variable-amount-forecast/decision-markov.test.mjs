import assert from 'node:assert/strict';
import test from 'node:test';
import {
  completionDistributionForFrozenState,
  DEFAULT_CONFIG,
} from '../../packages/prediction/dist/src/index.js';

const horizonDays = 14;

// Integrate each ordered path by updating the Beta row for its previous day.
// Stop at its first arrival so every completed path contributes exactly once.
function enumerateFirstArrival(posterior, start, target) {
  const counts = {
    DONE: [posterior.a.alpha, posterior.a.beta],
    SKIPPED: [posterior.b.alpha, posterior.b.beta],
  };
  const hitMass = Array(horizonDays).fill(0);
  function visit(day, previous, successes, mass) {
    if (day === horizonDays) return;
    const row = counts[previous];
    const chance = row[0] / (row[0] + row[1]);
    if (successes + 1 === target) {
      hitMass[day] += mass * chance;
    } else {
      row[0]++;
      visit(day + 1, 'DONE', successes + 1, mass * chance);
      row[0]--;
    }
    row[1]++;
    visit(day + 1, 'SKIPPED', successes, mass * (1 - chance));
    row[1]--;
  }
  visit(0, start, 0, 1);
  let cumulative = 0;
  return hitMass.map((mass) => (cumulative += mass));
}

for (const [a, b] of [[[2, 2], [2, 2]], [[23, 5], [3, 10]], [[6, 19], [11, 6]]]) {
  test(`M1 CDF agrees with ordered paths for Beta(${a}) and Beta(${b})`, () => {
    const posterior = { a: { alpha: a[0], beta: a[1] }, b: { alpha: b[0], beta: b[1] } };
    for (const start of ['DONE', 'SKIPPED']) {
      for (const target of [1, 3, 6, 14]) {
        const expected = enumerateFirstArrival(posterior, start, target);
        const actual = completionDistributionForFrozenState(
          posterior, start, target, { ...DEFAULT_CONFIG, horizonDays },
        );
        for (const [index, probability] of expected.entries()) {
          assert.ok(Math.abs(actual.cdf[index] - probability) < 1e-12,
            `${start} target=${target} day=${index + 1}: ${actual.cdf[index]} vs ${probability}`);
        }
        for (const [q, key] of [[0.5, 'p50Days'], [0.8, 'p80Days']]) {
          const day = expected.findIndex((probability) => probability >= q - 1e-12);
          assert.equal(actual[key], day < 0 ? null : day + 1, `${start} target=${target} ${key}`);
        }
      }
    }
  });
}
