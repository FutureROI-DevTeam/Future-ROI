import assert from 'node:assert/strict';
import test from 'node:test';
import { quantileDay } from './evaluate.mjs';
import { fitWeight, lossTerms, mixCdf } from './pressure-fit.mjs';

const constant = p => Array(14).fill(p);
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-12);
const weightedTerms = e => ({ ...lossTerms(e.all, e.recent, e.arrivals), weight: e.weight });

// Score the original binary events independently, including every feasible outcome.
function excess(example, w, day) {
  let total = 0;
  for (let d = 0; d < 14; d++) {
    const truth = Number(d + 1 >= day);
    const a = example.all[d], b = example.recent[d];
    total += ((1 - w) * a + w * b - truth) ** 2 - (a - truth) ** 2;
  }
  return total / 14;
}

function objective(examples, w) {
  return examples.reduce((sum, e) =>
    sum + e.weight * Math.max(...e.arrivals.map(day => excess(e, w, day))), 0);
}

test('worst excess loss can occur at an interior feasible day when the curves cross', () => {
  const e = { all: [0, ...Array(13).fill(0.9)], recent: constant(0.5), arrivals: [1, 2, 15], weight: 1 };
  const terms = lossTerms(e.all, e.recent, e.arrivals);
  assert.ok(excess(e, 0.4, 2) > Math.max(excess(e, 0.4, 1), excess(e, 0.4, 15)));
  for (const w of [0, 0.11, 0.5, 0.9, 1]) close(terms.quadratic * w ** 2 + terms.linear * w, objective([e], w));
});

test('weights, a non-arrival and ambiguous support give the analytical interior optimum', () => {
  const e = { all: constant(0), recent: constant(1) };
  const examples = [
    { ...e, arrivals: [1], weight: 3 },
    { ...e, arrivals: [15], weight: 1 },
    { ...e, arrivals: [1, 15], weight: 2 },
  ];
  // The third example can end after day 14. Worst excess is w² there.
  // Combined weighted loss is 6w² - 6w.
  close(fitWeight(examples.map(weightedTerms)), 0.5);
  close(fitWeight(examples.slice(0, 2).map(weightedTerms)), 0.75);
  close(fitWeight(examples.map(e => weightedTerms({ ...e, weight: e.weight * 1e307 }))), 0.5);
});

test('the analytical fit minimizes independently enumerated worst excess loss on a dense grid', () => {
  const e = [
    { all: constant(0.1), recent: constant(0.7), arrivals: [1, 3, 7], weight: 3 },
    { all: [0, ...Array(13).fill(0.9)], recent: constant(0.5), arrivals: [1, 2, 15], weight: 1 },
    { all: constant(0.95), recent: constant(0.25), arrivals: [14, 15], weight: 0.5 },
  ];
  const w = fitWeight(e.map(weightedTerms));
  assert.ok(w > 0 && w < 1);
  const optimum = objective(e, w);
  for (let i = 0; i <= 2000; i++) assert.ok(optimum <= objective(e, i / 2000) + 1e-12);
});

test('an empty or flat fit defaults to all history and endpoints are chosen when appropriate', () => {
  assert.equal(fitWeight([]), 0);
  const base = constant(0.7);
  assert.equal(fitWeight([{ ...lossTerms(base, base, [1, 15]), weight: 1 }]), 0);
  for (const [t, expected] of [[1, 1], [15, 0]]) {
    assert.equal(fitWeight([{ ...lossTerms(constant(0.2), constant(0.6), [t]), weight: 1 }]), expected);
  }
  assert.throws(() => lossTerms(base, base, []), /arrival/);
  assert.throws(() => fitWeight([{ quadratic: 1, linear: 0, weight: 0 }]), /weighted/);
});

test('mix whole CDFs before taking the discrete P80, preserving monotonicity and endpoints', () => {
  const early = constant(1), late = [...Array(13).fill(0), 1];
  assert.deepEqual(mixCdf(early, late, 0), early);
  assert.deepEqual(mixCdf(early, late, 1), late);
  const curve = mixCdf(early, late, 0.5);
  assert.deepEqual(curve, [...Array(13).fill(0.5), 1]);
  assert.equal(quantileDay(curve, 0.8), 14);
  assert.equal(quantileDay(mixCdf(constant(0.1), constant(0.7), 0.5), 0.8), null);
  assert.throws(() => mixCdf(early, late, 1.1), /Weight/);
});
