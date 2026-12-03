import assert from 'node:assert/strict';
import test from 'node:test';
import { freezeAvailability } from './availability.mjs';

const history = Array.from({ length: 84 }, (_, i) =>
  i < 70 ? [30, 150][i % 2] : [15, 45][i % 2]);
const asOf = '2025-01-01T18:00:00.000Z';
const before = '2024-12-31T12:00:00.000Z';
const after = '2025-01-01T18:00:00.001Z';
const freeze = (overrides = {}) => freezeAvailability({
  person: 'participant-a', asOf, timeZone: 'UTC', history: [...history], plans: [], ...overrides,
});
const plan = (day, status, recordedAt = before) => ({ day, recordedAt, status });

test('an eligible participant without declarations retains the fixed forecast and 14 unknown flags', () => {
  const snapshot = freeze();
  assert.equal(snapshot.person, 'participant-a');
  assert.equal(snapshot.asOf, asOf);
  assert.equal(snapshot.timeZone, 'UTC');
  assert.equal(snapshot.origin, 84);
  assert.equal(snapshot.eligible, true);
  assert.deepEqual(snapshot.flags, Array(14).fill('unreported'));
  assert.equal(snapshot.curves.fixed.length, 14);
  assert.deepEqual(snapshot.curves.planned, snapshot.curves.fixed);
  assert.ok(snapshot.curves.fixed.some(p => p > 0));
});

test('only the latest declaration at or before freeze time applies, regardless of input order', () => {
  const plans = [
    plan('2025-01-02', 'noRestriction', asOf), plan('2025-01-02', 'unavailable'),
    plan('2025-01-02', 'unavailable', after), plan('2025-01-03', 'unavailable', after),
    plan('2025-01-04', 'unavailable'), plan('2025-01-04', 'unreported', asOf),
    plan('2025-01-05', 'unavailable'), plan('2025-01-01', 'unavailable'),
    plan('2025-01-16', 'unavailable'),
  ];
  const expected = Array(14).fill('unreported');
  expected[0] = 'noRestriction';
  expected[3] = 'unavailable';
  const snapshot = freeze({ plans });
  assert.deepEqual(snapshot.flags, expected);
  assert.deepEqual(freeze({ plans: plans.toReversed() }), snapshot);
  assert.deepEqual(freeze({ plans: plans.filter(p => p.recordedAt <= asOf) }), snapshot);
});

test('the planned CDF advances once per unrestricted or unreported day, with zero before the first', () => {
  const baseline = freeze();
  const blocked = new Set([0, 1, 5, 8, 13]);
  const plans = baseline.dates.flatMap((day, i) =>
    blocked.has(i) ? [plan(day, 'unavailable')] : i % 2 === 0 ? [plan(day, 'noRestriction')] : []);
  const { curves, eligible } = freeze({ plans });
  assert.equal(eligible, true);
  assert.deepEqual(curves.all, baseline.curves.all);
  assert.deepEqual(curves.fixed, baseline.curves.fixed);
  let allowedDays = 0;
  for (let i = 0; i < 14; i++) {
    if (!blocked.has(i)) allowedDays++;
    assert.equal(curves.planned[i], allowedDays === 0 ? 0 : curves.fixed[allowedDays - 1]);
  }
  const fullBlackout = freeze({ plans: baseline.dates.map(day => plan(day, 'unavailable')) });
  assert.equal(fullBlackout.eligible, true);
  assert.deepEqual(fullBlackout.curves.planned, Array(14).fill(0));
});

test('a missing fortnight does not establish the slowdown that an observed zero fortnight does', () => {
  const prior = history.slice(0, 70);
  assert.equal(freeze({ history: prior.concat(Array(14).fill(null)) }).eligible, false);
  assert.equal(freeze({ history: prior.concat(Array(14).fill(0)) }).eligible, true);
});

test('the following 14 dates start after the local origin day, including both DST transitions', () => {
  for (const [timeZone, instant, first] of [
    ['America/New_York', '2025-03-09T04:30:00.000Z', '2025-03-09'], // 23:30 on March 8.
    ['America/New_York', '2025-11-02T04:30:00.000Z', '2025-11-03'], // 00:30 on November 2.
    ['Asia/Tokyo', '2025-02-28T14:59:59.999Z', '2025-03-01'],
    ['Asia/Tokyo', '2025-02-28T15:00:00.000Z', '2025-03-02'],
  ]) {
    const expected = Array.from({ length: 14 }, (_, i) =>
      new Date(Date.parse(first) + i * 86_400_000).toISOString().slice(0, 10));
    assert.deepEqual(freeze({ asOf: instant, timeZone }).dates, expected);
  }
});

test('rejects duplicate day and timestamp, invalid inputs, and ineligible origin lengths', () => {
  const record = plan('2025-01-02', 'unavailable');
  for (const overrides of [
    { plans: [record, { ...record }] },
    { plans: [record, { ...record, status: 'noRestriction' }] },
    { plans: [plan('2025-01-02', 'maybe')] },
    { plans: [plan('2025-01-02', 'unavailable', '2024-12-31T12:00:00Z')] },
    { person: '' }, { asOf: '2025-01-01T18:00:00Z' }, { timeZone: 'Mars/Local' },
    { history: history.slice(1) }, { history: [...history, 30] },
  ]) assert.throws(() => freeze(overrides));
});
