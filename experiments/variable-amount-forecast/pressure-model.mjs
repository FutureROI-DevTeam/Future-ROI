import { arrivalSupport } from './decision-score.mjs';
import { HORIZON } from './forecast.mjs';
import { fitWeight, mixCdf } from './pressure-fit.mjs';

function median(values) {
  const sorted = values.sort((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
}

function windowEnding(history, end) {
  return arrivalSupport(history.slice(end - HORIZON, end), 600);
}

export function typicalBand(historyWithinTerm) {
  if (historyWithinTerm.length < 3 * HORIZON) return null;
  const old = [];
  for (let t = historyWithinTerm.length - 2 * HORIZON; t >= HORIZON; t -= HORIZON) {
    old.push(windowEnding(historyWithinTerm, t));
  }
  return [median(old.map(days => days[0])), median(old.map(days => days.at(-1)))];
}

export function paceState(historyWithinTerm) {
  const ordinary = typicalBand(historyWithinTerm);
  if (!ordinary) return 'short';
  const [ordinaryFirst, ordinaryLast] = ordinary;
  const end = historyWithinTerm.length;
  const latest = windowEnding(historyWithinTerm, end);
  if (latest[0] > ordinaryLast) {
    return windowEnding(historyWithinTerm, end - HORIZON)[0] > ordinaryLast ? 'persistent' : 'single';
  }
  return latest.at(-1) <= ordinaryFirst ? 'usual' : 'uncertain';
}

function learnWeight(cases, weightOf) {
  if (!cases.length) return 0.5;
  const weighted = cases.map(entry => ({ ...entry, weight: weightOf(entry) }));
  const total = weighted.reduce((sum, entry) => sum + entry.weight, 0);
  const averageQuadratic = weighted.reduce((sum, e) => sum + e.weight * e.quadratic, 0) / total;
  // Matching conditions change relative contributions. They do not add observations.
  for (const e of weighted) e.weight = e.weight * cases.length / total;
  weighted.push({ quadratic: averageQuadratic, linear: -averageQuadratic, weight: 2 });
  return fitWeight(weighted);
}

export function pressureForecast(curves, past, state, calendar) {
  const { all, recent, switched } = curves;
  const cases = past.filter(e => e.quadratic > 0);
  const sameState = e => e.state === state;
  const sameCalendar = e => calendar != null && e.calendar === calendar;
  const weights = {
    global: learnWeight(cases, () => 1),
    state: learnWeight(cases, e => sameState(e) ? 2 : 1),
    calendarOnly: learnWeight(cases, e => sameCalendar(e) ? 2 : 1),
    calendar: learnWeight(cases, e => (sameState(e) ? 2 : 1) * (sameCalendar(e) ? 2 : 1)),
  };
  const forecast = { all, recent, switched, fixed: mixCdf(all, recent, 0.5) };
  for (const [name, weight] of Object.entries(weights)) forecast[name] = mixCdf(all, recent, weight);
  return { curves: forecast, weights, informative: cases.length,
    matched: { state: cases.filter(sameState).length, calendar: cases.filter(sameCalendar).length,
      both: cases.filter(e => sameState(e) && sameCalendar(e)).length } };
}
