import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { arrivalSupport } from './decision-score.mjs';
import { quantileDay } from './evaluate.mjs';
import { HORIZON, checkAmounts } from './forecast.mjs';
import { liboriusCalendar, minesCalendar } from './pressure-calendar.mjs';
import { lossTerms } from './pressure-fit.mjs';
import { paceState, pressureForecast, typicalBand } from './pressure-model.mjs';
import { summarizePressure } from './pressure-score.mjs';
import { comparePeriods, forecastSlowdown, scheduledOrigins } from './slowdown.mjs';
import { syntheticSlowdownDiaries } from './slowdown-evaluate.mjs';
import { readRelease } from './study-p80.mjs';

const remaining = 600;

export function pressureRows(diaries, { periods, calendarAt = () => null, firstDay = 84 } = {}) {
  const rows = [];
  for (const [person, days] of diaries) {
    checkAmounts(days, 'diary');
    const terms = periods ?? [[0, days.length]];
    const past = [];
    let pending = null, termIndex = 0;
    for (const origin of scheduledOrigins(days.length, terms)) {
      if (pending) {
        if (pending.origin + HORIZON > origin) throw new Error('Follow-up is still in progress');
        const truth = arrivalSupport(days.slice(pending.origin, pending.origin + HORIZON), remaining);
        past.push({ ...lossTerms(pending.all, pending.recent, truth), state: pending.state, calendar: pending.calendar });
        pending = null;
      }
      const baseline = forecastSlowdown(days.slice(0, origin));
      if (!baseline) continue;
      while (origin > terms[termIndex][1]) termIndex++;
      const term = days.slice(terms[termIndex][0], origin);
      const state = paceState(term), calendar = calendarAt(origin);
      const prediction = baseline.curves ? pressureForecast(baseline.curves, past, state, calendar) :
        { curves: null, weights: null, informative: past.filter(p => p.quadratic > 0).length };
      if (baseline.curves) pending = { origin, all: baseline.curves.all, recent: baseline.curves.recent, state, calendar };
      if (origin < firstDay) continue;
      const arrivals = arrivalSupport(days.slice(origin, origin + HORIZON), remaining);
      const band = typicalBand(term);
      rows.push({ person, origin, state, previousRule: baseline.state, calendar, arrivals,
        matured: past.length, ...prediction, futureVsTypical: band ? comparePeriods(band, arrivals) : null });
    }
  }
  return rows;
}

function conditions(primary) {
  const learned = primary.contrasts['state-all'];
  const finite = primary.models.state.p80;
  const checks = {
    early: primary.scored > 0 && learned.deltaEarlyDays[1] < 0,
    pinball: primary.scored > 0 && learned.deltaPinball[1] <= -.25,
    precision: learned.pinballBootstrap95 !== null && learned.pinballBootstrap95[1] < 0,
    issuance: primary.people > 0 && 10 * (primary.models.all.p80.finite - finite.finite) <= primary.people,
    delay: learned.shared.meanDayDifference !== null && learned.shared.meanDayDifference <= 1,
    distribution: primary.scored > 0 && learned.deltaRps[1] <= .01,
    learnsBeyondFixed: primary.scored > 0 && primary.contrasts['state-fixed'].deltaPinball[1] < 0,
  };
  return { checks, supported: Object.values(checks).every(Boolean),
    calibrated: finite.finite >= 60 && finite.wilson95[0] >= .75 && finite.wilson95[1] <= .90 };
}

function paceFollowup(rows) {
  return Object.fromEntries(['short', 'usual', 'uncertain', 'single', 'persistent'].map(state => {
    const group = rows.filter(r => r.state === state);
    return [state, { people: new Set(group.map(r => r.person)).size, origins: group.length,
      slower: group.filter(r => r.futureVsTypical === 'slower').length,
      notSlower: group.filter(r => r.futureVsTypical === 'notSlower').length,
      uncertain: group.filter(r => r.futureVsTypical === 'uncertain').length }];
  }));
}

export function evaluatePressure(diaries, options) {
  const rows = pressureRows(diaries, options), first = new Map();
  for (const row of rows) if (row.previousRule === 'slower' && !first.has(row.person)) first.set(row.person, row);
  const primary = summarizePressure([...first.values()]);
  return { participants: diaries.size, primary, panel: summarizePressure(rows), ...conditions(primary),
    followup: paceFollowup(rows),
    calendars: Object.fromEntries([null, 'ordinary', 'special', 'mixed'].map(k =>
      [k ?? 'unavailable', rows.filter(r => r.calendar === k).length])),
    ...(diaries.size === 1 ? { timerOrigins: rows.map(r => ({ origin: r.origin, state: r.state,
      calendar: r.calendar, previousRule: r.previousRule, matured: r.matured, informative: r.informative,
      weights: r.weights, actual: r.arrivals, deadlines: r.curves ? Object.fromEntries(
        Object.entries(r.curves).map(([name, cdf]) => [name, quantileDay(cdf, .8)])) : null })) } : {}) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [source, path] = process.argv.slice(2);
  let result;
  if (source === 'liborius' && path) {
    const strict = readRelease(source, path, 'unknownMorningOnly').diaries;
    result = { strict: evaluatePressure(strict), calendarScenario: evaluatePressure(strict, { calendarAt: liboriusCalendar }),
      alternateZeros: evaluatePressure(readRelease(source, path, 'recordedHoursOnly').diaries) };
  } else if (source === 'timer' && path) {
    const log = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
    const options = { periods: log.periods };
    if (log.source === 'mines-coursework-toggl') {
      const start = log.audit.semesters['S2023.csv'].start;
      options.calendarAt = origin => minesCalendar(origin, log.periods, start);
    }
    result = { source: log.source, ...evaluatePressure(new Map([[0, log.days]]), options) };
  } else if (source === 'synthetic' && !path) {
    result = Object.fromEntries(['stable', 'persistent', 'rebound', 'incomplete'].map(s =>
      [s, evaluatePressure(syntheticSlowdownDiaries(s, 112), { firstDay: 112 })]));
  } else throw new Error('Expected liborius <RData>, timer <converted JSON>, or synthetic');
  console.log(JSON.stringify(result, null, 2));
}
