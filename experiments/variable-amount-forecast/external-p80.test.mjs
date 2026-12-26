import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { evaluatePeople } from './external-p80.mjs';

const converter = fileURLToPath(new URL('ednet-days.py', import.meta.url));
function pythonFixture(script, input = null) {
  const executable = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const output = execFileSync(executable, ['-I', '-B', '-c', script, converter], {
    input: JSON.stringify(input), encoding: 'utf8',
  });
  return JSON.parse(output);
}

const convert = logs => pythonFixture(`
import json, runpy, sys
ednet = runpy.run_path(sys.argv[1])
def convert(log):
    rows = [{"timestamp": str((day + 100) * 86400000), "elapsed_time": value} for day, value in log]
    return ednet["days_from_log"](rows)
print(json.dumps([convert(log) for log in json.load(sys.stdin)]))
`, logs);

// In archive order u10 precedes u2 and u1. Real EdNet data are not a test dependency.
test('pilot and replication read disjoint people in ZIP order and verify the registered bytes', () => {
  const result = pythonFixture(`
import hashlib, io, json, runpy, sys, zipfile
ednet = runpy.run_path(sys.argv[1])
archive = io.BytesIO()
with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED) as z:
    z.writestr("KT1/", b"", compress_type=zipfile.ZIP_STORED)
    for person in [10, 2, 1]:
        z.writestr(f"KT1/u{person}.csv", f"timestamp,elapsed_time\\n0,{person}\\n")
        if person == 10: pilot_end = archive.tell()
    replication_end = archive.tell()
data = archive.getvalue()
for tag, first, last, end in [("pilot", 0, 1, pilot_end), ("replication", 1, 3, replication_end)]:
    ednet["COHORTS"][tag] = (first, last, end, hashlib.sha256(data[:end]).hexdigest())
def people(tag, content):
    return [int(next(rows)["elapsed_time"]) for rows in ednet["participant_files"](io.BytesIO(content), tag)]
try:
    people("pilot", data[:pilot_end-1])
except ValueError:
    rejected_truncated = True
else:
    rejected_truncated = False
print(json.dumps([people("pilot", data), people("replication", data), rejected_truncated]))
`);
  assert.deepEqual(result, [[10], [2, 1], true]);
});

test('event conversion distinguishes rounding, an explicit 0, invalid durations, blanks and end of tracking', () => {
  const [person] = convert([[
    [7, '45000000'], [0, '44999'], [0, '44999'], [1, '1'], [2, '90000'], [3, '0'],
    [4, ''], [5, '86400001'], [7, '45000000'], [27, '120000'],
  ]]);
  assert.deepEqual(person.days.slice(0, 8), [1, 1, 2, 0, null, null, 0, null]);
  assert.equal(person.blank.includes(3), false);
  assert.equal(person.blank.includes(4), false);
  assert.equal(person.blank.includes(6), true);
  assert.equal(person.days[27], 2);
  assert.deepEqual(person.days.slice(28), Array(14).fill(null));
});

const calendar = Array.from({ length: 28 }, (_, i) => i % 7 < 3 ? 0 : (i % 2 ? 80 : 250));
const withFuture = (history, future) => ({ days: [...history, ...future] });
const crossingOn = day => Array.from({ length: 14 }, (_, i) => i + 1 === day ? 600 : 0);

test('a later return cannot resolve a missing origin or change eligibility and forecast dates', () => {
  const history = calendar.slice(0, 27).map((value, i) => [i, String(value * 60000)]);
  const [left, returned] = convert([history, [...history, [40, '36000000']]]);
  for (const person of [left, returned]) {
    assert.equal(person.days[27], null);
    const summary = evaluatePeople([person], 28).high;
    assert.equal(summary.candidates, 1);
    assert.deepEqual(summary.reasons, { UNKNOWN_ORIGIN: 1 });
    assert.deepEqual(summary.overallFiniteRates, { m1: 0, iid: 0 });
  }
  const predictions = future => {
    const summary = evaluatePeople([withFuture(calendar, future)], 28).high;
    const profile = metric => [metric.finite, metric.meanCdfBefore, metric.meanCdfAt];
    return [summary.reasons, summary.common.sharedP80.meanDayDifference,
      profile(summary.p80OnIssued.m1), profile(summary.p80OnIssued.iid)];
  };
  assert.deepEqual(predictions(crossingOn(1)), predictions(Array(14).fill(null)));
});

test('censoring retains a feasible non-arrival and uses the same latent day for the paired hit difference', () => {
  const earlierM1 = Array.from({ length: 28 }, (_, i) => i < 7 ? 0 : (i % 2 ? 80 : 250));
  for (const [history, expected] of [[calendar, [0, 1]], [earlierM1, [-1, 0]]]) {
    const summary = evaluatePeople([withFuture(history, Array(14).fill(null))], 28).high;
    assert.deepEqual(summary.reachedBy14, { definite: 0, possible: 1 });
    for (const name of ['iid', 'm1']) assert.deepEqual(summary.p80OnIssued[name].hits, [0, 1]);
    assert.deepEqual(summary.common.sharedP80.hitDifference, expected);
    assert.deepEqual(summary.hitGain, expected);
    assert.equal(summary.hitGain95, null);
  }
  const blankDay = withFuture(calendar, crossingOn(15));
  blankDay.blank = [28];
  const primary = evaluatePeople([blankDay], 28).high;
  const sensitivity = evaluatePeople([blankDay], 28, true).high;
  assert.deepEqual(primary.reachedBy14, { definite: 0, possible: 0 });
  assert.deepEqual(sensitivity.reachedBy14, { definite: 0, possible: 1 });
  assert.equal(blankDay.days[28], 0);
});

test('a later deadline can increase hits while worsening RPS; opposite RPS signs reverse the gate', () => {
  // This history gives iid day 10 and M1 day 11. Repeat records are deterministic fixtures.
  function result(day) {
    const rows = Array.from({ length: 2 }, () => withFuture(calendar, crossingOn(day)));
    return evaluatePeople(rows, 28).high;
  }
  const day11 = result(11);
  assert.equal(day11.common.sharedP80.meanDayDifference, 1);
  assert.deepEqual(day11.p80OnIssued.m1.hits, [2, 2]);
  assert.deepEqual(day11.p80OnIssued.iid.hits, [0, 0]);
  assert.deepEqual(day11.hitGain95, [1, 1]);
  assert.equal(day11.checks.improvedCoverage, true);
  assert.ok(day11.common.contrasts['iid-m1'].deltaRps[1] < 0);
  assert.equal(day11.checks.rps, false);
  assert.equal(day11.earlyDateImprovement, false);
  const day1 = result(1);
  assert.deepEqual(day1.hitGain95, [0, 0]);
  assert.ok(day1.common.contrasts['iid-m1'].deltaRps[0] > 0);
  assert.equal(day1.checks.rps, true);
});

test('all-person issuance and all-issued Wilson include iid-only and unknown origins', () => {
  const active = Array.from({ length: 28 }, (_, i) => i % 2 ? 150 : 350);
  const people = [
    withFuture(calendar, crossingOn(1)), withFuture(calendar, crossingOn(1)),
    withFuture(active, crossingOn(15)), withFuture([...active.slice(0, -1), null], crossingOn(1)),
  ];
  const summary = evaluatePeople(people, 28).high;
  assert.equal(summary.candidates, 4);
  assert.deepEqual(summary.overallFiniteRates, { m1: 0.5, iid: 0.75 });
  assert.equal(summary.common.people, 2);
  assert.equal(summary.iidOnly.people, 1);
  assert.equal(summary.rpsUnavailable, 2);
  assert.equal(summary.rpsCommonNonWorse, true);
  assert.equal(summary.checks.rps, false);
  assert.equal(summary.checks.issuance, false);
  assert.deepEqual(summary.p80OnIssued.iid.hits, [2, 2]);
  assert.equal(summary.p80OnIssued.iid.finitePeople, 3);
  assert.deepEqual(summary.p80OnIssued.iid.wilson95, [0.2076596, 0.93850806]);
  assert.equal(summary.calibration, false);
});
