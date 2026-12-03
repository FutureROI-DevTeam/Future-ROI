import assert from 'node:assert/strict';
import test from 'node:test';
import { scoreAvailability } from './availability-score.mjs';

// March 7, 23:30 in Los Angeles. The first follow-up day (March 8) is 23 hours long.
const asOf = '2026-03-08T07:30:00.000Z';
const closed = '2026-03-22T07:00:00.000Z';
const dates = Array.from({ length: 14 }, (_, i) => '2026-03-' + String(i + 8).padStart(2, '0'));
const step = day => dates.map((_, i) => Number(i + 1 >= day));
function snapshot(person, flag = 'unavailable') {
  const flags = Array(14).fill('unreported');
  flags[0] = flag;
  return { person, origin: 84, timeZone: 'America/Los_Angeles', asOf, dates: dates.slice(), flags,
    curves: { all: step(3), fixed: step(3), planned: step(flag === 'unavailable' ? 4 : 3) } };
}
const actual = day => dates.map((_, i) => i + 1 === day ? 600 : 0);
const follow = (person, days) => ({ person, asOf, days });
const score = (a, b) => scoreAvailability(a, b, closed);

test('requires all fourteen local dates to have ended, including across DST', () => {
  const s = snapshot('A'), f = follow('A', actual(4));
  assert.throws(() => scoreAvailability([s], [f], '2026-03-22T06:59:59.999Z'), /follow-up is still open/);
  assert.equal(score([s], [f]).all.people, 1);
  assert.throws(() => score([{ ...s, dates: [dates[1], ...dates.slice(1)] }], [f]), /local dates/);
  assert.throws(() => score([{ ...s, timeZone: 'Asia/Tokyo' }], [f]), /local dates/);
  assert.throws(() => scoreAvailability([s], [f], '2026-03-22'));
});

test('matches people by identifier, preserves all-unknown follow-up and counts action despite a declared restriction', () => {
  const a = snapshot('A'), b = snapshot('B', 'noRestriction'), c = snapshot('C', 'unreported');
  // Other restrictions follow the issued deadline and cannot change this step CDF's P80.
  a.flags[5] = a.flags[6] = 'unavailable';
  const days = actual(4);
  days[0] = 30;
  days[3] = 570;
  days[6] = null;
  const res = score([a, b, { ...c, curves: null }], [
    follow('C', Array(14).fill(null)), follow('A', days), follow('B', Array(14).fill(null)),
  ]);
  assert.equal(res.all.people, 3);
  assert.equal(res.all.scoredPeople, 2);
  assert.equal(res.all.models.planned.p80.finiteRate, 2 / 3);
  assert.deepEqual(res.byDeclaration.onlyNoRestriction.models.planned.p80.hits, [0, 1]);
  assert.deepEqual(res.all.contrasts['planned-fixed'].shared.hitDifference, [1, 1]);
  assert.deepEqual(res.all.contrasts['planned-all'].shared.hitDifference, [1, 1]);
  assert.equal(res.byDeclaration.anyUnavailable.people, 1);
  assert.equal(res.byDeclaration.unreported.unknownOrigin, 1);
  assert.deepEqual(res.unavailableDays, { total: 3, studied: 1, zero: 1, unknown: 1,
    studyRateAmongKnown: 0.5, studyRateBounds: [1 / 3, 2 / 3] });
});

test('relative criteria use planned minus fixed; passing a tiny example cannot establish absolute calibration', () => {
  const res = score(['A','B'].map(p => snapshot(p)), ['A','B'].map(p => follow(p, actual(4))));
  assert.deepEqual(res.all.contrasts['planned-fixed'].deltaEarlyDays, [-1, -1]);
  assert.deepEqual(res.all.contrasts['planned-fixed'].pinballBootstrap95, [-0.8, -0.8]);
  assert.equal(res.relativeCriteriaMet, true);
  assert.equal(res.calibrated, false);
  assert.equal(res.interpretation, 'descriptiveBelowCalibrationSample');
  const empty = score([], []);
  assert.equal(empty.relativeCriteriaMet, false);
  assert.equal(empty.interpretation, 'noScoredParticipants');
  assert.deepEqual(empty.unavailableDays.studyRateBounds, [null, null]);
});

test('calibration requires enough independent issuances and a Wilson envelope fully inside the band', () => {
  function cohort(n) {
    const snapshots = Array.from({ length: n }, (_, i) => snapshot(i, 'unreported'));
    const outcomes = snapshots.map(({ person }) => follow(person, actual(person % 5 === 0 ? 5 : 3)));
    return score(snapshots, outcomes);
  }
  assert.equal(cohort(60).calibrated, false);
  const large = cohort(300);
  assert.deepEqual(large.all.models.planned.p80.hits, [240, 240]);
  assert.equal(large.calibrated, true);
});

test('excludes neither non-finite issued curves nor null forecasts from the issuance denominator', () => {
  const a = snapshot('A'), b = snapshot('B', 'unreported');
  a.flags.fill('unavailable');
  a.curves.planned = step(15);
  const res = score([a,{ ...b, curves: null }], [follow('A', actual(15)),follow('B', actual(3))]);
  assert.equal(res.all.models.fixed.p80.finite, 1);
  assert.equal(res.all.models.planned.p80.finite, 0);
  assert.equal(res.all.models.planned.p80.denominator, 2);
  assert.deepEqual(res.all.models.planned.earlyDays, [0, 0]);
  assert.equal(res.checks.issuance, false);
  assert.equal(res.checks.delay, false);
});

test('rejects duplicate, missing, extra, mismatched, or malformed records', () => {
  const s = snapshot('A'), f = follow('A', actual(4));
  assert.throws(() => score([s, { ...s, origin: 98 }], [f]), /Duplicate participant snapshot/);
  assert.throws(() => score([s], [f, f]), /Duplicate participant follow-up/);
  assert.throws(() => score([s], []), /Missing or mismatched/);
  assert.throws(() => score([s], [f, { ...f, person: 'Z' }]), /outside frozen cohort/);
  assert.throws(() => score([s], [{ ...f, asOf: '2026-03-08T07:30:00.001Z' }]), /mismatched/);
  assert.throws(() => score([s], [{ ...f, days: Array(14) }]), /follow-up amounts/);
  assert.throws(() => score([{ ...s, flags: Array(14).fill('unknown') }], [f]), /declaration flags/);
  assert.throws(() => score([{ ...s, curves: { all: step(3) } }], [f]), /frozen distributions/);
});
