import assert from 'node:assert/strict';
import test from 'node:test';
import { scoreDirect } from './direct-score.mjs';

const deadline = day => Array.from({ length: 14 }, (_, i) => Number(i + 1 >= day));
function row(person, arrivals, direct, iid) {
  return { person, arrivals, curves: { direct, middle: direct, empirical: iid, iid, day14: deadline(14) } };
}

test('takes the first discrete P80 and compares both forecasts at each identical possible arrival', () => {
  const direct = [0.6, 0.79, 0.79, ...Array(11).fill(0.8)];
  const result = scoreDirect([row('a', [2, 4, 15], direct, deadline(2))]);
  assert.deepEqual(result.models.direct.earlyDays, [0, 11]);
  assert.deepEqual(result.models.direct.lateDays, [0, 2]);
  assert.deepEqual(result.models.direct.pinball, [0, 8.8]);
  const comparison = result.contrasts.direct;
  assert.deepEqual(comparison.deltaPinball, [-1.6, 0.4]);
  assert.deepEqual(comparison.deltaEarlyDays, [-2, 0]);
  assert.deepEqual(comparison.deltaLateDays, [0, 2]);
  assert.equal(comparison.pinballBootstrap95, null);
  assert.equal(comparison.shared.later, 1);
  assert.equal(comparison.shared.meanDayDifference, 2);
  assert.deepEqual(comparison.shared.hitDifference, [0, 1]);
  assert.deepEqual(comparison.shared.candidate.hits, [0, 1]);
  assert.deepEqual(comparison.shared.iid.hits, [0, 1]);
  assert.equal(result.models.direct.p80.meanCdfBefore, 0.79);
  assert.equal(result.models.direct.p80.meanCdfAt, 0.8);
});

test('scores a beyond-horizon P80 at day 15 and counts an unknown origin only in issuance', () => {
  const unavailable = { person: 'unknown', curves: null, arrivals: [] };
  const result = scoreDirect([
    row('a', [1], Array(14).fill(0.79), deadline(5)),
    row('b', [15], deadline(15), deadline(5)),
    unavailable,
  ]);
  assert.deepEqual([result.people, result.scored, result.unknownOrigin], [3, 2, 1]);
  assert.equal(result.models.iid.p80.finiteRate, 0.66666667);
  assert.deepEqual(result.models.iid.p80.hits, [1, 1]);
  assert.equal(result.models.direct.p80.finite, 0);
  assert.equal(result.models.direct.p80.wilson95, null);
  assert.deepEqual(result.models.direct.pinball, [1.4, 1.4]);
  assert.deepEqual(result.models.direct.lateDays, [7, 7]);
  assert.deepEqual(result.models.direct.earlyDays, [0, 0]);
  assert.deepEqual(result.contrasts.direct.deltaPinball, [-3, -3]);
  assert.equal(result.contrasts.direct.shared.meanDayDifference, null);
  assert.equal(result.checks.delay, false);
  assert.equal(result.checks.issuance, false);
  assert.equal(result.improved, false);
  assert.throws(() => scoreDirect([unavailable, unavailable]), /one forecast origin/);
});

test('an improvement in capped loss can pass the relative gate without establishing 80% calibration', () => {
  const result = scoreDirect([0, 1].map(person => row(person, [6], deadline(6), deadline(5))));
  assert.deepEqual(result.contrasts.direct.deltaPinball, [-0.8, -0.8]);
  assert.deepEqual(result.contrasts.direct.pinballBootstrap95, [-0.8, -0.8]);
  assert.deepEqual(result.contrasts.direct.deltaRps, [-1 / 14, -1 / 14]);
  assert.equal(result.improved, true);
  assert.equal(result.calibration, false);
  const missing = scoreDirect([{ person: 0, arrivals: [1, 15], curves: null }]);
  assert.deepEqual(missing.models.direct.pinball, [null, null]);
  assert.equal(missing.models.direct.p80.finiteRate, 0);
  assert.equal(missing.improved, false);
});

test('a paired RPS deterioration just above the threshold fails before display rounding', () => {
  const result = scoreDirect([row('a', [15], Array(14).fill(0.10000001), deadline(15))]);
  assert.ok(result.contrasts.direct.deltaRps[1] > 0.01);
  assert.equal(result.checks.rps, false);
});

test('absolute calibration uses both missingness endpoints of the Wilson interval', () => {
  const known = Array.from({ length: 200 }, (_, i) => row(i, [i < 165 ? 7 : 15], deadline(7), deadline(7)));
  assert.equal(scoreDirect(known).calibration, true);
  const uncertain = known.map((r, i) => i < 165 ? { ...r, arrivals: [7, 15] } : r);
  const result = scoreDirect(uncertain);
  assert.equal(result.models.direct.p80.finite, 200);
  assert.deepEqual(result.models.direct.p80.hits, [0, 165]);
  assert.equal(result.calibration, false);
});

test('diagnoses pooled forecasts on the same people while preserving the registered comparisons', () => {
  const rows = [0, 1].map(person => row(person, [5], deadline(4), deadline(7)));
  rows.push({ person: 2, arrivals: [], curves: null });
  const registered = scoreDirect(rows);
  rows[0].curves.pooled = deadline(5);
  assert.deepEqual(scoreDirect(rows), registered);
  rows[1].curves.pooled = deadline(5);
  const { poolingCheck, ...primary } = scoreDirect(rows);
  assert.deepEqual(primary, registered);
  assert.equal(poolingCheck.p80.finiteRate, 0.66666667);
  assert.deepEqual(poolingCheck.p80.hits, [2, 2]);
  assert.deepEqual(poolingCheck.pooledVsIid.deltaPinball, [-0.4, -0.4]);
  const paired = poolingCheck.directVsPooled;
  assert.deepEqual(paired.pinballBootstrap95, [0.8, 0.8]);
  assert.deepEqual(paired.deltaRps, [1 / 14, 1 / 14]);
  assert.deepEqual(paired.shared.hitDifference, [-2, -2]);
  assert.equal(paired.shared.meanDayDifference, -1);
  assert.deepEqual(paired.shared.pooled.hits, [2, 2]);
  assert.equal(Object.hasOwn(paired.shared, 'iid'), false);
});
