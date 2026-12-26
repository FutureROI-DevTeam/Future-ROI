import { pathToFileURL } from 'node:url';
import { commonDates, scoreWeeks, summarize } from './evaluate-personal-weeks.mjs';
import { readRelease } from './study-p80.mjs';

const names = ['neighbor', 'separated', 'anchored', 'combined', 'recent'];
const pairs = [['separated', 'neighbor'], ['anchored', 'neighbor'], ['combined', 'neighbor'],
  ['combined', 'recent'], ['combined', 'anchored']];
const mean = xs => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
const observed = days => days.filter(x => x !== null);

function recentMinutes(history) {
  return 7 * mean(observed(history.slice(-14))); // Every issued forecast has an observed origin.
}

export function paceGroup(history) {
  if (history.length < 42) return 'insufficient';
  const recent = observed(history.slice(-14));
  const earlier = observed(history.slice(-42, -14));
  if (recent.length < 10 || earlier.length < 20 || mean(earlier) === 0) return 'insufficient';
  const ratio = mean(recent) / mean(earlier);
  if (ratio <= 0.75) return 'slower';
  if (ratio >= 1.25) return 'faster';
  return 'stable';
}

function weeklyErrors(complete, predictMinutes) {
  const errors = complete.map(row => predictMinutes(row) - row.actualMinutes);
  return { mae: mean(errors.map(Math.abs)), bias: mean(errors) };
}

function evaluateOrigin(diaries, origin, historyDays) {
  const rows = scoreWeeks(diaries.values(), origin, historyDays, 600, names, { compareReinforcements: true });
  const high = rows.filter(row => row.group === 'high');
  const issued = high.filter(row => !row.forecast.reason);
  const complete = issued.filter(row => row.actualMinutes !== null);
  return { origin, historyDays, participants: rows.length, high: summarize(high, names, pairs),
    recent14: weeklyErrors(complete, row => recentMinutes(row.history)),
    commonP80: commonDates(issued, 'neighbor', 'combined'),
    training: Object.fromEntries(['blocks', 'weekBlocks'].map(key => [key, {
      none: issued.filter(row => row.forecast[key] === 0).length,
      aboveEight: issued.filter(row => row.forecast[key] > 8).length,
      mean: mean(issued.map(row => row.forecast[key])),
    }])) };
}

function diagnoseOrigin(diaries, origin) {
  const rows = scoreWeeks(diaries.values(), origin, 84, 600);
  const high = rows.filter(row => row.group === 'high');
  const groups = {};
  for (const group of ['slower', 'stable', 'faster', 'insufficient']) {
    const members = high.filter(row => paceGroup(row.history) === group);
    const issued = members.filter(row => !row.forecast.reason);
    const complete = issued.filter(row => row.actualMinutes !== null);
    const metrics = summarize(members, ['neighbor'], []).metrics.neighbor;
    groups[group] = { people: members.length, issued: issued.length, complete: complete.length,
      p80Dates: metrics.p80Dates, hits: metrics.hits,
      neighbor: weeklyErrors(complete, row => row.forecast.neighbor.minutes),
      recent: weeklyErrors(complete, row => row.forecast.recent.minutes),
      recent14: weeklyErrors(complete, row => recentMinutes(row.history)) };
  }
  return { origin, groups, commonP80: commonDates(high.filter(row => !row.forecast.reason), 'base', 'neighbor') };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3) throw new Error('Usage: evaluate-week-reinforcements.mjs <data_project2.RData>');
  const { diaries } = readRelease('liborius', process.argv[2], 'recordedHoursOnly');
  const scenarios = [84, 98, 126].flatMap(origin => [84, 28].map(window => evaluateOrigin(diaries, origin, window)));
  const diagnostics = [112, 140].map(origin => diagnoseOrigin(diaries, origin));
  console.log(JSON.stringify({ protocol: 'week-reinforcements-v1', remainingMinutes: 600, scenarios, diagnostics }));
}
