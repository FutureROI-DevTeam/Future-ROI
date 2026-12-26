import assert from 'node:assert/strict';
import test from 'node:test';
import { directHistory, fitDirect } from './direct-arrival.mjs';
import { quantileDay } from './evaluate.mjs';

test('only the latest 21 calendar days contribute; each complete 14-day window has equal weight', () => {
  const recent = Array(21).fill(0);
  recent[7] = 600;
  const result = directHistory(recent);
  // The same arrival is day 8, 7, ..., 1 of the eight past windows.
  assert.equal(result.x, 4.5);
  assert.deepEqual(result.empirical, Array.from({ length: 14 }, (_, i) => Math.min(8, i + 1) / 8));
  assert.deepEqual(directHistory([...Array(30).fill(1200), ...recent]), result);
  assert.equal(quantileDay(result.empirical, 0.8), 7);
  assert.throws(() => directHistory(recent.slice(0, 13)), /14-day/);
});

test('unknown effort between possible and definite arrival and right-tail day 15 remain distinct', () => {
  const history = Array(14).fill(0);
  history[1] = null;
  history[9] = 600;
  const result = directHistory(history);
  assert.equal(result.x, 6);
  assert.deepEqual(result.empirical, [0, ...Array(8).fill(0.5), ...Array(5).fill(1)]);
  const unknown = directHistory(Array(14).fill(null));
  assert.equal(unknown.x, 8);
  assert.deepEqual(unknown.empirical, Array(14).fill(0.5));
  assert.equal(quantileDay(unknown.empirical, 0.8), null);
  assert.deepEqual(directHistory(Array(14).fill(0)), { x: 15, empirical: Array(14).fill(0) });
});

test('weighted ties and increasing adjacent blocks are pooled before interpolation; endpoints are constant', () => {
  const fit = fitDirect([
    { x: 8, arrivals: [15], weight: 1 },
    { x: 2, arrivals: [15], weight: 2 },
    { x: 4, arrivals: [1], weight: 1 },
    { x: 2, arrivals: [1], weight: 1 },
  ]);
  for (const [x, expected] of [[-1, 0.5], [2, 0.5], [3, 0.5], [4, 0.5], [6, 0.25], [20, 0]]) {
    assert.deepEqual(fit(x), { direct: Array(14).fill(expected), middle: Array(14).fill(expected) });
  }
  assert.equal(quantileDay(fit(2).direct, 0.5), 1);
  assert.equal(quantileDay(fit(2).direct, 0.8), null);
});

test('middle fits midpoint labels before pooling, including a single-knot uncertain fit', () => {
  const sample = { x: 1, arrivals: [1, 15], weight: 1 };
  const alone = fitDirect([sample]);
  assert.deepEqual(alone(100), { direct: Array(14).fill(0), middle: Array(14).fill(0.5) });
  const fit = fitDirect([sample, { x: 2, arrivals: [1], weight: 0.5 }, { x: 2, arrivals: [15], weight: 0.5 }]);
  // Direct pooled means are 1/4. Midpoint labels at both x already average to 1/2.
  // Averaging two independently fitted endpoint regressions would instead give 5/8 and 3/8.
  for (const x of [1, 1.5, 2]) {
    assert.deepEqual(fit(x), { direct: Array(14).fill(0.25), middle: Array(14).fill(0.5) });
  }
});

test('all deadline fits agree with an exhaustive min-max characterization and give ordered CDFs', () => {
  const examples = [
    { x: 1, arrivals: [2, 3, 10], weight: 3 },
    { x: 2, arrivals: [7, 9, 15], weight: 2 },
    { x: 3, arrivals: [1, 8], weight: 1 },
    { x: 4, arrivals: [4], weight: 4 },
    { x: 5, arrivals: [3, 15], weight: 1 },
  ];
  const fit = fitDirect(examples);
  // A decreasing least-squares fit at a knot is min_{u<=i} max_{v>=i} of
  // weighted interval means [u,v]. This oracle uses no block merging.
  for (const [i, { x }] of examples.entries()) {
    const curve = fit(x);
    for (const name of ['direct', 'middle']) {
      for (let d = 1; d <= 14; d++) {
        let expected = Infinity;
        for (let u = 0; u <= i; u++) {
          let max = -Infinity;
          for (let v = i; v < examples.length; v++) {
            let sum = 0, total = 0;
            for (const { arrivals, weight } of examples.slice(u, v + 1)) {
              const definite = Number(arrivals.at(-1) <= d);
              sum += weight * (name === 'direct' ? definite : (definite + Number(arrivals[0] <= d)) / 2);
              total += weight;
            }
            max = Math.max(max, sum / total);
          }
          expected = Math.min(expected, max);
        }
        assert.ok(Math.abs(curve[name][d - 1] - expected) < 1e-12);
      }
    }
  }
  for (let x = 0; x <= 6; x += 0.25) {
    const { direct, middle } = fit(x);
    for (let d = 0; d < 14; d++) {
      assert.ok(0 <= direct[d] && direct[d] <= middle[d] && middle[d] <= 1);
      if (d > 0) assert.ok(direct[d - 1] <= direct[d] && middle[d - 1] <= middle[d]);
    }
  }
  assert.throws(() => fitDirect([]), /training example/);
  assert.throws(() => fitDirect([{ x: 1, arrivals: [15, 1], weight: 1 }]), /sorted feasible/);
});
