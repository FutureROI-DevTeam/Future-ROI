import { assess, bootstrap, coverage } from './decision-score.mjs';
import { quantileDay, rps } from './evaluate.mjs';
import { HORIZON } from './forecast.mjs';

const names = ['direct', 'middle', 'empirical', 'iid', 'day14'];
const level = 0.8;
const round = x => Number(x.toFixed(8));
const rate = (n, total) => total ? round(n / total) : null;
const bounds = values => [Math.min(...values), Math.max(...values)];
const sumBounds = pairs => pairs.reduce(([lo, hi], [a, b]) => [lo + a, hi + b], [0, 0]);
export const meanBounds = pairs => sumBounds(pairs).map(sum => rate(sum, pairs.length));
const p80 = (row, name) => quantileDay(row.curves[name], level);

function cappedLoss(quantile, actual) {
  const forecast = quantile ?? HORIZON + 1;
  const early = Math.max(actual - forecast, 0);
  const late = Math.max(forecast - actual, 0);
  return { early, late, pinball: (4 * early + late) / 5 };
}

export function deadlineDifferences(arrivals, candidate, baseline) {
  // Both forecasts face the same possible first arrival for this person.
  const losses = arrivals.map(day => [cappedLoss(candidate, day), cappedLoss(baseline, day)]);
  const difference = key => bounds(losses.map(([a, b]) => a[key] - b[key]));
  return { pinball: difference('pinball'), early: difference('early'), late: difference('late') };
}

function compare(rows, name, reference = 'iid') {
  const pinball = [], earlyDays = [], lateDays = [], distribution = [];
  const hitDifferences = [], common = [], delays = [];
  for (const row of rows) {
    const candidate = p80(row, name), baseline = p80(row, reference);
    const loss = deadlineDifferences(row.arrivals, candidate, baseline);
    pinball.push(loss.pinball);
    earlyDays.push(loss.early);
    lateDays.push(loss.late);
    distribution.push(bounds(row.arrivals.map(day =>
      rps(row.curves[name], day) - rps(row.curves[reference], day))));
    if (candidate === null || baseline === null) continue;
    common.push(row);
    delays.push(candidate - baseline);
    hitDifferences.push(bounds(row.arrivals.map(day =>
      Number(day <= candidate) - Number(day <= baseline))));
  }
  return {
    deltaPinball: meanBounds(pinball), pinballBootstrap95: bootstrap(pinball),
    deltaEarlyDays: meanBounds(earlyDays), deltaLateDays: meanBounds(lateDays),
    // The RPS threshold is continuous. Keep full precision for its decision.
    deltaRps: sumBounds(distribution).map(sum => rows.length ? sum / rows.length : null),
    rpsBootstrap95: bootstrap(distribution),
    shared: {
      people: common.length, earlier: delays.filter(d => d < 0).length,
      equal: delays.filter(d => d === 0).length, later: delays.filter(d => d > 0).length,
      meanDayDifference: rate(delays.reduce((a, b) => a + b, 0), common.length),
      hitDifference: sumBounds(hitDifferences), hitRateDifference: meanBounds(hitDifferences),
      hitRateBootstrap95: bootstrap(hitDifferences), candidate: coverage(common, name, level, true),
      [reference]: coverage(common, reference, level, true),
    },
  };
}

export function scoreDirect(rows) {
  const people = new Set(rows.map(row => row.person));
  if (people.size !== rows.length || rows.some(row => row.person == null)) {
    throw new Error('Expected one forecast origin per identified participant');
  }
  // An unknown origin has no forecast at all. Only an issued CDF whose P80
  // exceeds the observation horizon receives day 15 in the capped loss.
  const issued = rows.filter(row => row.curves !== null);
  const hasPooled = issued.length > 0 && issued.every(row => row.curves.pooled != null);
  const evaluated = assess(issued, hasPooled ? [...names, 'pooled'] : names);
  const models = {};
  for (const name of names) {
    const losses = issued.map(row => {
      const q = p80(row, name);
      return row.arrivals.map(day => cappedLoss(q, day));
    });
    const lossRange = key => meanBounds(losses.map(possible => bounds(possible.map(x => x[key]))));
    const { rps: absoluteRps, p80: observed } = evaluated.models[name];
    models[name] = {
      p80: { ...observed, finiteRate: rate(observed.finite, rows.length) },
      rps: absoluteRps, pinball: lossRange('pinball'), earlyDays: lossRange('early'),
      lateDays: lossRange('late'),
    };
  }
  const contrasts = Object.fromEntries(names.filter(name => name !== 'iid')
    .map(name => [name, compare(issued, name)]));
  const primary = contrasts.direct, direct = models.direct.p80, iid = models.iid.p80;
  const checks = {
    pinball: primary.deltaPinball[1] !== null && primary.deltaPinball[1] <= -0.25,
    bootstrap: primary.pinballBootstrap95 !== null && primary.pinballBootstrap95[1] < 0,
    issuance: rows.length > 0 && 10 * (iid.finite - direct.finite) <= rows.length,
    delay: primary.shared.meanDayDifference !== null && primary.shared.meanDayDifference <= 1,
    rps: primary.deltaRps[1] !== null && primary.deltaRps[1] <= 0.01,
  };
  const poolingCheck = hasPooled ? {
    p80: { ...evaluated.models.pooled.p80, finiteRate: rate(evaluated.models.pooled.p80.finite, rows.length) },
    pooledVsIid: compare(issued, 'pooled'), directVsPooled: compare(issued, 'direct', 'pooled'),
  } : null;
  return {
    people: rows.length, scored: issued.length, unknownOrigin: rows.length - issued.length,
    models, contrasts, checks, improved: Object.values(checks).every(Boolean),
    calibration: direct.finite >= 60 && direct.wilson95[0] >= 0.75 && direct.wilson95[1] <= 0.90,
    ...(poolingCheck ? { poolingCheck } : {}),
  };
}
