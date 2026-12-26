import { quantileDay } from './evaluate.mjs';
import { HORIZON } from './forecast.mjs';
import { deadlineDifferences, meanBounds } from './direct-score.mjs';
import { byPerson, summarizeForecasts } from './slowdown-score.mjs';

const mixtures = ['fixed', 'global', 'state', 'calendarOnly', 'calendar'];
const models = ['all', 'recent', 'switched', ...mixtures];
const weightComparisons = [
  ['global', 'fixed'], ['state', 'global'], ['calendarOnly', 'global'],
  ['calendar', 'state'], ['calendar', 'calendarOnly'],
];
const comparisons = [
  ...weightComparisons, ['state', 'all'], ['state', 'fixed'], ['calendar', 'all'],
  ['switched', 'all'], ['recent', 'all'], ['fixed', 'all'], ['global', 'all'],
  ['state', 'recent'], ['state', 'switched'],
];

function count(rows) {
  return { occurrences: rows.length, people: new Set(rows.map(row => row.person)).size };
}

function pressureSupport(rows) {
  const origins = [];
  const priorCountByOrigin = {};
  for (const row of rows) {
    if (row.curves === null) continue;
    if (!Number.isSafeInteger(row.informative) || row.informative < 0) {
      throw new Error('Expected the number of informative past origins');
    }
    for (const name of mixtures.slice(1)) {
      const weight = row.weights?.[name];
      if (!Number.isFinite(weight) || weight < 0 || weight > 1) {
        throw new Error('Expected the recent-history weight for ' + name);
      }
    }
    // This histogram counts forecasts. The same past case may inform several forecasts.
    priorCountByOrigin[row.informative] = (priorCountByOrigin[row.informative] ?? 0) + 1;
    const day = Object.fromEntries(models.map(name => [name, quantileDay(row.curves[name], .8) ?? HORIZON + 1]));
    origins.push({ person: row.person, informative: row.informative, day, arrivals: row.arrivals,
      weights: { ...row.weights, fixed: .5 }, firstEndpoint: Math.min(day.all, day.recent),
      lastEndpoint: Math.max(day.all, day.recent) });
  }
  const changes = {};
  for (const [name, reference] of weightComparisons) {
    const different = origins.filter(r => r.day[name] !== r.day[reference]);
    changes[name + '-' + reference] = {
      weight: count(origins.filter(r => Math.abs(r.weights[name] - r.weights[reference]) > 1e-12)),
      deadline: count(different),
      gainedFinite: count(different.filter(r => r.day[reference] > HORIZON)),
      lostFinite: count(different.filter(r => r.day[name] > HORIZON)),
    };
  }
  // A convex mixture's P80 is between its two component P80s (tail capped at day 15).
  // When T exceeds both endpoints, no weight can issue a late enough deadline.
  const bothEndpointsTooEarly = {
    definite: count(origins.filter(r => r.arrivals[0] > r.lastEndpoint)),
    possible: count(origins.filter(r => r.arrivals.at(-1) > r.lastEndpoint)),
  };
  const bothEndpointsTooLate = {
    definite: count(origins.filter(r => r.arrivals.at(-1) < r.firstEndpoint)),
    possible: count(origins.filter(r => r.arrivals[0] < r.firstEndpoint)),
  };
  // The oracle knows the realized day. The best date inside this interval
  // may not be a quantile attained by any actual mixture.
  const oracleIntervalVsAll = byPerson(origins, r => {
    const differences = r.arrivals.map(day => {
      const closest = Math.max(r.firstEndpoint, Math.min(day, r.lastEndpoint));
      return deadlineDifferences([day], closest, r.day.all).pinball[0];
    });
    return [Math.min(...differences), Math.max(...differences)];
  });
  const outsideEndpointRange = Object.fromEntries(mixtures.map(name => [name, count(origins.filter(r =>
    r.day[name] < r.firstEndpoint || r.day[name] > r.lastEndpoint))]));
  return { informativeHistory: count(origins.filter(r => r.informative > 0)),
    noInformativeHistory: count(origins.filter(r => r.informative === 0)),
    priorCountByOrigin, changes, bothEndpointsTooEarly, bothEndpointsTooLate,
    sameEndpointDay: count(origins.filter(r => r.firstEndpoint === r.lastEndpoint)),
    oracleIntervalVsAll: { deltaPinball: meanBounds(oracleIntervalVsAll) }, outsideEndpointRange };
}

export function summarizePressure(rows) {
  const summary = summarizeForecasts(rows, models, comparisons);
  return { ...summary, support: pressureSupport(rows) };
}
