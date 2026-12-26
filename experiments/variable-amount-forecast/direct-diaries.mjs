import { pathToFileURL } from 'node:url';
import { arrivalSupport } from './decision-score.mjs';
import { directHistory, fitDirect } from './direct-arrival.mjs';
import { scoreDirect } from './direct-score.mjs';
import { HORIZON } from './forecast.mjs';
import { personalForecast } from './personal.mjs';
import { variability } from './personal-weeks.mjs';
import { readRelease, splitRelease } from './study-p80.mjs';
import { readStudy5 } from './study5-p80.mjs';

const target = 600;
const trainOrigins = [21, 35, 49, 63, 77];
const lastDay = Array.from({ length: HORIZON }, (_, i) => Number(i + 1 === HORIZON));

function prefix(days, origin) {
  if (origin < HORIZON || origin + HORIZON > days.length) throw new Error('Incomplete calendar');
  return days.slice(Math.max(0, origin - 21), origin);
}

export function donorExamples(diaries) {
  const examples = [];
  for (const [person, days] of diaries) {
    const cases = [];
    for (const origin of trainOrigins) {
      const history = prefix(days, origin);
      if (variability(history) !== 'high' || history.at(-1) === null) continue;
      cases.push({ person, x: directHistory(history).x,
        arrivals: arrivalSupport(days.slice(origin, origin + HORIZON), target) });
    }
    for (const entry of cases) examples.push({ ...entry, weight: 1 / cases.length });
  }
  return examples;
}

function fitDonors(donors) {
  const predict = fitDirect(donors);
  // Post-evaluation diagnostic: same labels and weights, with no information about individual pace.
  const pooled = fitDirect(donors.map(donor => ({ ...donor, x: 0 })))(0).direct;
  const speeds = donors.map(donor => donor.x);
  return { predict, pooled, fastest: Math.min(...speeds), slowest: Math.max(...speeds) };
}

export function evaluateDirect(diaries, origin, donors, leavePersonOut = false) {
  const shared = leavePersonOut ? null : fitDonors(donors);
  const rows = [];
  let population = 0;
  let insufficient = 0;
  let unknownFuture = 0;
  let outsideTrainingRange = 0;
  for (const [person, days] of diaries) {
    population++;
    const history = prefix(days, origin);
    const group = variability(history);
    if (group === 'insufficient') insufficient++;
    if (group !== 'high') continue;
    let curves = null;
    if (history.at(-1) !== null) {
      // In the within-study evaluation no response from this participant enters the population fit.
      const model = shared ?? fitDonors(donors.filter(donor => donor.person !== person));
      const { x, empirical } = directHistory(history);
      if (x < model.fastest || x > model.slowest) outsideTrainingRange++;
      const iid = personalForecast(history, target).curves.iidEmpirical;
      curves = { ...model.predict(x), empirical, iid, day14: lastDay, pooled: model.pooled };
    }
    const future = days.slice(origin, origin + HORIZON);
    if (future.includes(null)) unknownFuture++;
    rows.push({ person, curves, arrivals: arrivalSupport(future, target) });
  }
  const eligible = rows.filter(r => r.curves !== null);
  return { population, origin, insufficient, unknownFuture, outsideTrainingRange, reachedBy14: reachedCounts(rows),
    eligibleReachedBy14: reachedCounts(eligible),
    ...(leavePersonOut ? { samePeopleAcrossPhases: phaseComparison(donors, eligible) } : {}),
    ambiguousArrival: rows.filter(r => r.arrivals.length > 1).length, ...scoreDirect(rows) };
}

function reachedCounts(rows) {
  return [rows.filter(r => r.arrivals.at(-1) <= HORIZON).length,
    rows.filter(r => r.arrivals[0] <= HORIZON).length];
}

function summarizeDonors(donors) {
  return { people: new Set(donors.map(d => d.person)).size, windows: donors.length,
    ambiguous: donors.filter(d => d.arrivals.length > 1).length, reachedBy14: reachedCounts(donors) };
}

function phaseComparison(donors, eligible) {
  const evaluated = new Set(eligible.map(row => row.person));
  const earlier = donors.filter(d => evaluated.has(d.person));
  const contributing = new Set(earlier.map(row => row.person));
  const later = eligible.filter(row => contributing.has(row.person));
  return { earlier: summarizeDonors(earlier), later: { people: later.length, reachedBy14: reachedCounts(later) } };
}

export function runDirectStudy(liboriusPath, study5Path, longerPath) {
  const strict = readRelease('liborius', liboriusPath, 'unknownMorningOnly');
  const relaxed = readRelease('liborius', liboriusPath, 'recordedHoursOnly');
  const [study5, reportedZeros] = readStudy5(study5Path);
  const { holdout } = splitRelease(readRelease('longer', longerPath, 'recordedHoursOnly'));
  const strictDonors = donorExamples(strict.diaries);
  const relaxedDonors = donorExamples(relaxed.diaries);
  const study5Evaluation = (people, donors) => evaluateDirect(people.map(p => p.days).entries(), 21, donors);
  return {
    protocol: 'direct-arrival-p80-v1', trainOrigins, target, horizon: HORIZON,
    training: { primary: summarizeDonors(strictDonors), relaxed: summarizeDonors(relaxedDonors) },
    study5: study5Evaluation(study5, strictDonors),
    liborius: evaluateDirect(strict.diaries, 119, strictDonors, true),
    longer: evaluateDirect(holdout.entries(), 16, strictDonors),
    sensitivity: {
      study5ReportedZeros: study5Evaluation(reportedZeros, strictDonors),
      study5RelaxedDonors: study5Evaluation(study5, relaxedDonors),
      liboriusRelaxed: evaluateDirect(relaxed.diaries, 119, relaxedDonors, true),
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 5) throw new Error('Expected Liborius, Study 5 and 30-day diary release paths');
  console.log(JSON.stringify(runDirectStudy(...process.argv.slice(2)), null, 2));
}
