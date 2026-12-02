import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { checkAmounts } from './forecast.mjs';
import { quantileDay } from './evaluate.mjs';
import { readRelease } from './study-p80.mjs';
import { comparePeriods, diaryRows } from './slowdown.mjs';
import { summarizeSlowdown } from './slowdown-score.mjs';

const states = ['slower', 'notSlower', 'uncertain'];
const count = (rows, condition) => rows.filter(condition).length;

function checkCandidate(primary, panel, name) {
  const primaryDiff = primary.contrasts[name + '-all'];
  const entireDiff = panel.contrasts[name + '-recent'];
  const finite = primary.models[name].p80;
  return {
    early: primary.scoredPeople > 0 && primaryDiff.deltaEarlyDays[1] < 0,
    pinball: primary.scoredPeople > 0 && primaryDiff.deltaPinball[1] <= -0.25,
    precision: primaryDiff.pinballBootstrap95 !== null && primaryDiff.pinballBootstrap95[1] < 0,
    issuance: primary.people > 0 && 10 * (primary.models.all.p80.finite - finite.finite) <= primary.people,
    delay: primaryDiff.shared.meanDayDifference !== null && primaryDiff.shared.meanDayDifference <= 1,
    rps: primary.scoredPeople > 0 && primaryDiff.deltaRps[1] <= .01,
    versusAlwaysRecent: panel.scoredPeople > 0 && entireDiff.deltaPinball[1] < 0,
  };
}

export function evaluateSlowdown(diaries, onlyOrigin, periods) {
  const rows = diaryRows(diaries, onlyOrigin, periods);
  const slower = rows.filter(row => row.state === 'slower');
  const firstByPerson = new Map();
  for (const row of slower) if (!firstByPerson.has(row.person)) firstByPerson.set(row.person, row);
  const first = [...firstByPerson.values()];
  const primary = summarizeSlowdown(first, true);
  const panel = summarizeSlowdown(rows, true);
  const finite = primary.models.switched.p80;
  const checks = checkCandidate(primary, panel, 'switched');
  // Does the next observed fortnight also take longer than the original fortnight?
  // This diagnostic uses follow-up only after the rule has issued its forecast.
  const followup = Object.fromEntries(states.map(state => [state,
    count(first, row => comparePeriods(row.before, row.arrivals) === state)]));
  const example = row => ({ origin: row.origin, before: row.before, recent: row.current, actual: row.arrivals,
    deadlines: row.curves ? Object.fromEntries(Object.entries(row.curves).map(([name, cdf]) =>
      [name, quantileDay(cdf, .8)])) : null });
  return {
    protocol: 'slowdown-window-v1', participants: diaries.size,
    fallback: count(rows, row => row.fallback), firstTriggerFollowup: followup,
    firstTrigger: primary, panel,
    byState: Object.fromEntries(states.map(state => [state, summarizeSlowdown(rows.filter(r => r.state === state), true)])),
    timerTriggers: diaries.size === 1 ? slower.map(example) : undefined,
    exploratoryBlendChecks: checkCandidate(primary, panel, 'blend'),
    checks, supportsSwitch: Object.values(checks).every(Boolean),
    supportsCalibration: finite.finite >= 60 && finite.wilson95 !== null &&
      finite.wilson95[0] >= .75 && finite.wilson95[1] <= .90,
  };
}

// Latent paths and missingness draws are shared across mechanisms to isolate the effect of persistence.
export function syntheticSlowdownDiaries(scenario, origin = 56) {
  let seed = 3521203;
  const draw = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const diaries = new Map();
  for (let person = 0; person < 512; person++) {
    const days = Array.from({ length: origin + 14 }, (_, d) => {
      const slow = scenario !== 'stable' && d >= origin - 14 && (scenario !== 'rebound' || d < origin);
      const active = draw() < (slow ? .35 : .8);
      const amount = [30, 90, 180][Math.floor(draw() * 3)];
      const hidden = draw() < (active ? .1 : .4);
      return scenario === 'incomplete' && hidden ? null : active ? amount : 0;
    });
    diaries.set(person, days);
  }
  return diaries;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [source, path] = process.argv.slice(2);
  let result;
  if (source === 'synthetic' && !path) {
    result = Object.fromEntries(['stable', 'persistent', 'rebound', 'incomplete'].map(s =>
      [s, evaluateSlowdown(syntheticSlowdownDiaries(s), 56)]));
  } else if (source === 'liborius' && path) {
    result = Object.fromEntries(['unknownMorningOnly', 'recordedHoursOnly'].map(policy =>
      [policy, evaluateSlowdown(readRelease(source, path, policy).diaries)]));
  } else if (source === 'timer' && path) {
    const log = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
    checkAmounts(log.days, 'timer diary');
    result = { source: log.source, calendarDays: log.days.length, audit: log.audit,
      ...evaluateSlowdown(new Map([[0, log.days]]), undefined, log.periods) };
  } else throw new Error('Expected synthetic, liborius <RData>, or timer <calendar.json>');
  console.log(JSON.stringify(result, null, 2));
}
