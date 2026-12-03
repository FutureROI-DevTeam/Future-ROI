import { execFileSync } from 'node:child_process';
import { availabilityCurves, validOrigin } from './availability.mjs';
import { ledgerSupport } from './availability-ledger.mjs';
import { arrivalSupport } from './decision-score.mjs';
import { deadlineDifferences, meanBounds } from './direct-score.mjs';
import { quantileDay, rps } from './evaluate.mjs';
import { calendar, HORIZON } from './forecast.mjs';
import { variability } from './personal-weeks.mjs';
import { personalForecast } from './personal.mjs';
import { comparePeriods } from './slowdown.mjs';

const goal = 600;
export const endOfDay = day => Date.parse(day + 'T23:59:59+09:00') / 1000;

export function openDiaryArchive(repository, release, readEntries) {
  const git = (args, input) => execFileSync('git', ['-C', repository, ...args],
    { input, maxBuffer: 16 * 1024 * 1024 });
  let available = 0;
  const commits = git(['rev-list', '--first-parent', '--reverse', '--timestamp', release])
    .toString().trim().split('\n').map(line => {
      const [seconds, sha] = line.trim().split(' ');
      // A backdated child cannot make its parents' information available earlier.
      available = Math.max(available, Number(seconds));
      return { available, sha };
    });
  const trees = new Map(), contents = new Map();
  function readTree(sha) {
    if (!trees.has(sha)) {
      const entries = git(['-c', 'core.quotePath=false', 'ls-tree', '-r', sha]).toString().trim().split('\n').flatMap(line => {
        const [, oid, path] = /^\d+ blob ([a-f0-9]+)\t(.+)$/.exec(line) ?? [];
        return path?.endsWith('.md') ? [{ path, oid }] : [];
      });
      const unread = [...new Set(entries.map(row => row.oid))].filter(oid => !contents.has(oid));
      if (unread.length) {
        const blobs = git(['cat-file', '--batch'], unread.join('\n') + '\n');
        let cursor = 0;
        for (const oid of unread) {
          const end = blobs.indexOf(10, cursor);
          const [id, kind, size] = blobs.toString('ascii', cursor, end).split(' ');
          if (id !== oid || kind !== 'blob') throw new Error('Unexpected Git blob');
          cursor = end + 1;
          contents.set(oid, blobs.toString('utf8', cursor, cursor + Number(size)));
          cursor += Number(size) + 1;
        }
      }
      const files = new Map(entries.map(({ path, oid }) => [path, contents.get(oid)]));
      trees.set(sha, readEntries(files));
    }
    return trees.get(sha);
  }
  const commitOn = day => commits.findLast(commit => commit.available <= endOfDay(day));
  return { commits, readTree, commitOn };
}

function score(first, origin, history, flags, actual, ledger) {
  const group = variability(history.slice(-28));
  const base = personalForecast(history, goal);
  const followup = Array.from({ length: HORIZON }, (_, i) => actual.get(first.date(origin + i)) ?? null);
  const daily = arrivalSupport(followup, goal);
  const checked = ledger && ledgerSupport(followup, ledger.start, ledger.future, goal);
  const arrivals = checked ? checked.arrivals : daily;
  const row = { day: first.date(origin - 1), origin, variability: group,
    firstPlannedRest: flags.includes('unavailable') ? flags.indexOf('unavailable') + 1 : null,
    knownFollowup: followup.filter(value => value !== null).length, arrivals,
    ...(checked && { consistentLedger: checked.compatible, narrowed: arrivals.length < daily.length }) };
  if (!base.curves || group === 'insufficient') return { ...row, issued: false };
  const all = base.curves.iidEmpirical;
  const recent = personalForecast(history.slice(-HORIZON), goal).curves?.iidEmpirical ?? all;
  const curves = availabilityCurves(all, recent, flags);
  const fixed = quantileDay(curves.fixed, 0.8), planned = quantileDay(curves.planned, 0.8);
  const hits = q => q === null ? null : [Number(arrivals.at(-1) <= q), Number(arrivals[0] <= q)];
  const rpsDelta = arrivals.map(day => rps(curves.planned, day) - rps(curves.fixed, day));
  return { ...row, issued: true, all: quantileDay(all, 0.8), fixed, planned, fixedHits: hits(fixed), plannedHits: hits(planned),
    delta: deadlineDifferences(arrivals, planned, fixed), rpsDelta: [Math.min(...rpsDelta), Math.max(...rpsDelta)] };
}

function repeatedSummary(rows) {
  // These are overlapping forecast dates for one person. Never bootstrap
  // them as independent people. Unknown arrivals keep paired score bounds.
  function deadlines(model) {
    const finite = rows.filter(row => row[model] !== null);
    const hits = [0, 1].map(i => finite.reduce((n, row) => n + row[model + 'Hits'][i], 0));
    return { finite: finite.length, hits };
  }
  const common = rows.filter(row => row.fixed !== null && row.planned !== null);
  const addedHits = common.map(row => row.arrivals.map(d => Number(d <= row.planned) - Number(d <= row.fixed)));
  return { origins: rows.length, fixed: deadlines('fixed'), planned: deadlines('planned'),
    addedHits: [addedHits.reduce((n, hits) => n + Math.min(...hits), 0),
      addedHits.reduce((n, hits) => n + Math.max(...hits), 0)],
    certainlyLowerLoss: rows.filter(row => row.delta.pinball[1] < 0).length,
    certainlyHigherLoss: rows.filter(row => row.delta.pinball[0] > 0).length,
    early: meanBounds(rows.map(row => row.delta.early)), late: meanBounds(rows.map(row => row.delta.late)),
    pinball: meanBounds(rows.map(row => row.delta.pinball)), rps: meanBounds(rows.map(row => row.rpsDelta)) };
}

export function replayDiary({ firstDay, closedDay, historyAt, actual, plans, recurring = false, ledgerAt }) {
  const first = calendar(firstDay);
  const scheduled = { examined: 0, high: 0, slower: 0 };
  const reports = [], repeated = [], ledgerRows = [];
  let primary = null, firstHigh = null, firstHighWithPlan = null;
  for (let origin = 28; first.date(origin - 1 + HORIZON) < closedDay; origin++) {
    const day = first.date(origin - 1), grid = validOrigin(origin);
    const last = first.date(origin - 1 + HORIZON);
    const active = plans.filter(plan => plan.issued <= day && plan.day > day && plan.day <= last);
    const declaredToday = active.some(plan => plan.issued === day);
    if (!declaredToday && !grid && (origin < 84 || (firstHigh && !(recurring && active.length)))) continue;
    const diary = historyAt(day);
    const history = Array.from({ length: origin }, (_, i) => diary.get(first.date(i)) ?? null);
    const group = variability(history.slice(-28));
    const flags = Array.from({ length: HORIZON }, (_, i) =>
      active.some(plan => plan.day === first.date(origin + i)) ? 'unavailable' : 'unreported');
    if (grid) {
      scheduled.examined++;
      if (group === 'high') {
        scheduled.high++;
        const before = arrivalSupport(history.slice(-28, -14), goal);
        const after = arrivalSupport(history.slice(-14), goal);
        if (comparePeriods(before, after) === 'slower') {
          scheduled.slower++;
          primary ??= score(first, origin, history, flags, actual);
        }
      }
    }
    if (declaredToday) reports.push(score(first, origin, history, flags, actual));
    if (origin >= 84 && group === 'high' && history.at(-1) !== null) {
      firstHigh ??= score(first, origin, history, flags, actual);
      if (declaredToday || (recurring && active.length)) {
        const result = score(first, origin, history, flags, actual);
        firstHighWithPlan ??= result;
        if (recurring) repeated.push(result);
        if (recurring && ledgerAt) {
          ledgerRows.push(score(first, origin, history, flags, actual, ledgerAt(day)));
        }
      }
    }
  }
  const observed = [...new Set(plans.map(plan => plan.day))].map(day => actual.get(day) ?? null);
  const byTiming = recurring ? {
    all: repeatedSummary(repeated),
    byFixedP80: repeatedSummary(repeated.filter(row => row.fixed !== null && row.firstPlannedRest <= row.fixed)),
    afterFixedP80: repeatedSummary(repeated.filter(row => row.fixed !== null && row.firstPlannedRest > row.fixed)),
    noFiniteFixedP80: repeatedSummary(repeated.filter(row => row.fixed === null)),
  } : null;
  return { participants: 1, firstDay, closedDay, scheduled, primary, firstHigh, firstHighWithPlan, byTiming,
    ...(ledgerAt && { recordedLedger: { ...repeatedSummary(ledgerRows),
      consistent: ledgerRows.filter(row => row.consistentLedger).length,
      narrowed: ledgerRows.filter(row => row.narrowed).length } }),
    restDates: { studied: observed.filter(n => n > 0).length, zero: observed.filter(n => n === 0).length,
      unknown: observed.filter(n => n === null).length }, declarations: reports };
}
