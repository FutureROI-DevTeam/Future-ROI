import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { arrivalSupport, assess, bootstrap, coverage } from './decision-score.mjs';
import { checkAmounts, forecastMarkov, HORIZON } from './forecast.mjs';
import { quantileDay } from './evaluate.mjs';
import { personalForecast } from './personal.mjs';
import { variability } from './personal-weeks.mjs';

const TARGET = 600;
const names = ['iid', 'm1'];
const dataSources = {
  'ednet-kt1-pilot': { origin: 28, sha256: 'a6f9d2e1eaa80454804568dcc026e625ce5b195f434918563739d69d5e0a75c7', people: 4000 },
  'ednet-kt1-replication': { origin: 28, sha256: '7ec71d31c8e9083b350e72df88413c1b3dbf3d17c2bad3df2afb66d80fb1789f', people: 240000 },
};

function forecast(history) {
  const iid = personalForecast(history, TARGET);
  if (iid.reason) return { reason: iid.reason };
  const curves = { iid: iid.curves.iidEmpirical };
  const m1 = forecastMarkov('2000-01-01', history, TARGET);
  if (m1.reason) return { reason: m1.reason, curves };
  curves.m1 = m1.curves.m1Empirical;
  return { curves, quantiles: { m1: m1.fixedQuantiles.m1Empirical } };
}

function sharedCoverageInterval(rows) {
  const pairs = [];
  for (const row of rows) {
    const iid = quantileDay(row.curves.iid, 0.8);
    const fixed = row.quantiles.m1;
    const m1 = fixed ? fixed.p80Days : quantileDay(row.curves.m1, 0.8);
    if (iid === null || m1 === null) continue;
    const gain = row.arrivals.map(day => Number(day <= m1) - Number(day <= iid));
    pairs.push([Math.min(...gain), Math.max(...gain)]);
  }
  return bootstrap(pairs);
}

function summarize(group) {
  const common = group.filter(row => row.curves?.m1);
  const iidOnly = group.filter(row => row.curves?.iid && !row.curves.m1);
  const evaluated = assess(common, names);
  const additional = assess(iidOnly, ['iid']);
  const hitGain95 = sharedCoverageInterval(common);
  const comparison = evaluated.contrasts['iid-m1'];
  const m1 = evaluated.models.m1.p80, iid = evaluated.models.iid.p80;
  const { sharedP80 } = evaluated;
  const finiteIid = iid.finite + additional.models.iid.p80.finite;
  const rate = n => group.length ? n / group.length : null;
  const rpsCommonNonWorse = comparison.bootstrap95 !== null && comparison.bootstrap95[0] >= 0;
  const gain = sharedP80.hitDifference.map(v => sharedP80.people ? v / sharedP80.people : null);
  // At the same feasible outcomes, M1 is closer to 0.8 on the early side when
  // M1 hits more often and the two coverages have midpoint below 0.8.
  // Both upper hit counts are achieved by assigning each person's earliest feasible day.
  const closerFromBelow = sharedP80.hitDifference[0] > 0 &&
    sharedP80.m1.hits[1] + sharedP80.iid.hits[1] < 1.6 * sharedP80.people;
  const checks = {
    shared60: sharedP80.people >= 60,
    improvedCoverage: hitGain95 !== null && hitGain95[0] > 0,
    closerTo80: closerFromBelow,
    rps: common.length === group.length && rpsCommonNonWorse,
    issuance: group.length > 0 && rate(m1.finite) >= rate(finiteIid) - 0.1,
  };
  return { candidates: group.length, common: evaluated, iidOnly: additional, reasons: counts(group),
    rpsCommonNonWorse, rpsUnavailable: group.length - common.length,
    p80OnIssued: { iid: coverage(common.concat(iidOnly), 'iid', 0.8, true), m1 },
    overallFiniteRates: { m1: rate(m1.finite), iid: rate(finiteIid) }, hitGain: gain, hitGain95,
    earlyDateImprovement: Object.values(checks).every(Boolean), checks,
    calibration: m1.finite >= 60 && m1.wilson95 !== null && m1.wilson95[0] >= 0.75 && m1.wilson95[1] <= 0.90,
    reachedBy14: { definite: common.filter(r => r.arrivals.at(-1) <= HORIZON).length,
      possible: common.filter(r => r.arrivals[0] <= HORIZON).length },
    followupWithUnknown: common.filter(r => r.future.includes(null)).length };
}

function counts(rows) {
  const result = {};
  for (const { reason } of rows) result[reason ?? 'COMMON'] = (result[reason ?? 'COMMON'] ?? 0) + 1;
  return result;
}

export function evaluatePeople(people, origin, unknownBlank = false) {
  const rows = people.map(({ days, blank = [], crossesOrigin = false }, person) => {
    if (days.length !== origin + HORIZON) throw new Error('Invalid calendar length');
    checkAmounts(days, 'days');
    const sequence = days.slice();
    if (unknownBlank) for (const i of blank) sequence[i] = null;
    const history = sequence.slice(0, origin), future = sequence.slice(origin);
    const fit = forecast(history);
    return { person, high: variability(history) === 'high', crossesOrigin, ...fit, future,
      arrivals: fit.curves ? arrivalSupport(future, TARGET) : [] };
  });
  const high = rows.filter(r => r.high);
  const result = { all: summarize(rows), high: summarize(high) };
  if (!unknownBlank && people.some(p => Object.hasOwn(p, 'blank'))) {
    result.timing = { affected: rows.filter(r => r.crossesOrigin).length,
      highAffected: high.filter(r => r.crossesOrigin).length,
      highWithoutCrossing: summarize(high.filter(r => !r.crossesOrigin)) };
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const input = JSON.parse(readFileSync(process.argv[2], 'utf8').replace(/^\uFEFF/, ''));
  const spec = dataSources[input.source];
  if (!spec || input.origin !== spec.origin || input.sha256 !== spec.sha256 ||
      input.people.length !== spec.people) throw new Error('Unexpected public release or cohort');
  console.log(JSON.stringify({ protocol: 'external-m1-p80-v2', source: input.source, sha256: input.sha256,
    primary: evaluatePeople(input.people, input.origin),
    unknownBlank: evaluatePeople(input.people, input.origin, true) }));
}
