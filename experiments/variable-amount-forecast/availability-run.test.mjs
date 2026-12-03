import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runAvailability } from './availability-run.mjs';

const now = '2025-03-25T20:00:00.000Z'; // Local day 84.
const closedAt = '2025-04-23T00:00:00.000Z';
const member = { person: 'A', firstHistoryDay: '2025-01-01', timeZone: 'UTC' };
const roster = { mode: 'prospective', evidence: 'invented diary', closedAt, lastOrigin: 98, people: [member] };
const history = Array.from({ length: 84 }, (_, i) => (i < 70 ? [60, 240] : [30, 120])[i % 2]);
const row = { person: 'A', history, plans: [{ day: '2025-03-26', status: 'unavailable', recordedAt: now }] };

function directory(t) {
  const dir = mkdtempSync(join(tmpdir(), 'roi-availability-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('freeze once at actual issue time, keep real minutes on a declared off-day, and close once', t => {
  const dir = directory(t);
  runAvailability('init', dir, roster, now);
  assert.throws(() => runAvailability('init', dir, roster, now), /EEXIST/);
  assert.throws(() => runAvailability('freeze', dir, { ...row, asOf: now }, now), /system clock/);
  const receipt = runAvailability('freeze', dir, row, now);
  assert.equal(receipt.eligible, true);
  assert.throws(() => runAvailability('freeze', dir, { ...row, plans: [] }, now), /EEXIST/);
  const followup = [{ person: 'A', asOf: receipt.asOf, days: Array(14).fill(100) }];
  assert.throws(() => runAvailability('score', dir, followup, now), /has not ended/);
  const report = runAvailability('score', dir, followup, closedAt);
  assert.equal(report.eligible, 1);
  assert.equal(report.unavailableDays.studied, 1);
  assert.equal(report.calibrated, false);
  assert.throws(() => runAvailability('score', dir, followup, closedAt), /EEXIST/);
});

test('a missing earlier scheduled origin or missing participant blocks final scoring', t => {
  const dir = directory(t);
  runAvailability('init', dir, { ...roster, mode: 'archived' }, closedAt);
  const later = '2025-04-08T20:00:00.000Z';
  runAvailability('freeze', dir, { ...row, history: history.concat(history.slice(-14)), asOf: later }, closedAt);
  assert.throws(() => runAvailability('score', dir, [], closedAt), /ENOENT/);
  runAvailability('freeze', dir, { ...row, asOf: now }, closedAt);
  assert.throws(() => runAvailability('score', dir, [], closedAt), /follow-up/);
});
