import assert from 'node:assert/strict';
import test from 'node:test';
import { arrivalSupport, assess } from './decision-score.mjs';

const dates = Array.from({ length: 14 }, (_, i) => i + 1);
const early = Array(14).fill(1), late = Array(14).fill(0);
const row = (person, arrivals, a = early, b = late) => ({ person, arrivals, curves: { paired: a, reference: b } });

test('paired P80 coverage compares exactly the same issued origins and leaves all origins in RPS', () => {
  const second = [0, ...Array(13).fill(1)];
  const pair = (person, iid, m1) => ({ person, arrivals: [2], curves: { iid, m1 } });
  const result = assess([pair('p', early, second), pair('p', late, early), pair('q', early, late)], ['iid', 'm1']);
  assert.equal(result.occurrences, 3);
  assert.equal(result.models.iid.p80.finite, 2);
  assert.equal(result.models.m1.p80.finite, 2);
  assert.equal(result.sharedP80.occurrences, 1);
  assert.equal(result.sharedP80.m1Later, 1);
  assert.deepEqual(result.sharedP80.hitDifference, [1, 1]);
  assert.deepEqual(result.sharedP80.iid.hits, [0, 0]);
  assert.deepEqual(result.sharedP80.m1.hits, [1, 1]);
});

test('fixed-amount missing days have a cap while a missing actual quantity can cross on day one', () => {
  const blank = Array(14).fill(null);
  assert.deepEqual(arrivalSupport(blank, 180, 30), [...dates.slice(5), 15]);
  assert.deepEqual(arrivalSupport(blank, 180), [...dates, 15]);
  assert.deepEqual(arrivalSupport(blank, 451, 30), [15]);
  const future = [15, null, 0, 2, null, 0, 8, null, 9, 0, 0, null, 0, 0];
  const possible = new Set();
  for (let bits = 0; bits < 16; bits++) {
    let i = 0, count = 0, first = 15;
    for (const [d, x] of future.entries()) {
      count += x === null ? (bits >>> i++) & 1 : Number(x > 0);
      if (count * 30 >= 180) { first = d + 1; break; }
    }
    possible.add(first);
  }
  assert.deepEqual(arrivalSupport(future, 180, 30), [...possible].sort((a, b) => a - b));
});

test('empty and single-person cohorts distinguish absence from a genuine zero', () => {
  const names = ['paired', 'reference'];
  const empty = assess([], names);
  assert.deepEqual(empty.models.paired.rps, [null, null]);
  assert.deepEqual(empty.models.paired.p80.fraction, [null, null]);
  assert.equal(empty.models.paired.p80.wilson95, null);
  assert.equal(empty.contrasts['paired-reference'].bootstrap95, null);
  const single = assess([row('A', [1, 15])], names);
  assert.deepEqual(single.models.paired.p80.hits, [0, 1]);
  assert.deepEqual(single.models.paired.p80.wilson95, [0, 1]);
  assert.deepEqual(single.models.reference.p80.fraction, [null, null]);
  assert.equal(single.models.reference.p80.finiteRate, 0);
  assert.deepEqual(single.contrasts['paired-reference'].deltaRps, [-1, 1]);
  assert.equal(single.contrasts['paired-reference'].bootstrap95, null);
});

test('RPS averages within participant first, P80 counts dates and distinct recipients', () => {
  const rows = [row('many', [1]), row('many', [1]), row('many', [1]), row('one', [15])];
  const result = assess(rows, ['paired', 'reference']);
  assert.deepEqual([result.occurrences, result.people], [4, 2]);
  assert.deepEqual(result.models.paired.rps, [0.5, 0.5]);
  assert.deepEqual(result.contrasts['paired-reference'].deltaRps, [0, 0]);
  assert.deepEqual(result.contrasts['paired-reference'].bootstrap95, [-1, 1]);
  assert.deepEqual(result.models.paired.p80.hits, [3, 3]);
  assert.equal(result.models.paired.p80.finitePeople, 2);
  assert.equal(result.models.paired.p80.finite, 4);
  assert.equal(result.models.paired.p80.wilson95, null);
});

test('exact model dates override rounded CDF thresholds, including a nonfinite date', () => {
  const cdf = [0.8 - 5e-13, ...Array(13).fill(0.84)];
  const sample = row('one', [2], cdf, cdf);
  sample.quantiles = { paired: { p50Days: 1, p80Days: 2 }, reference: { p80Days: null } };
  const { models } = assess([sample], ['paired', 'reference']);
  assert.deepEqual(models.paired.p80.hits, [1, 1]);
  assert.equal(models.paired.p80.meanCdfAt, 0.84);
  assert.equal(models.paired.p80.meanCdfBefore, 0.8);
  assert.equal(models.reference.p80.finite, 0);
});

test('observation ambiguity cancels for identical paths in the dependence ablations', () => {
  const sample = { person: 1, arrivals: [1, 15],
    curves: { paired: early, independentAmounts: early, independentDays: early } };
  const result = assess([sample], Object.keys(sample.curves));
  assert.deepEqual(result.models.paired.rps, [0, 1]);
  for (const key of ['paired-independentDays', 'paired-independentAmounts', 'independentAmounts-independentDays']) {
    assert.deepEqual(result.contrasts[key].deltaRps, [0, 0]);
  }
});
