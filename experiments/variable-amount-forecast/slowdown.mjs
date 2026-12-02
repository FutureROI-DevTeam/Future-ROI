import { arrivalSupport } from './decision-score.mjs';
import { HORIZON } from './forecast.mjs';
import { personalForecast } from './personal.mjs';
import { variability } from './personal-weeks.mjs';

const remaining = 600;

export function comparePeriods(before, after) {
  if (after[0] > before.at(-1)) return 'slower';
  if (after.at(-1) <= before[0]) return 'notSlower';
  return 'uncertain';
}

export function forecastSlowdown(history) {
  if (history.length < 2 * HORIZON) throw new Error('Two 14-day periods are required');
  const last28 = history.slice(-2 * HORIZON);
  if (variability(last28) !== 'high') return null;
  const recentDays = last28.slice(HORIZON);
  const before = arrivalSupport(last28.slice(0, HORIZON), remaining);
  const current = arrivalSupport(recentDays, remaining);
  const state = comparePeriods(before, current);
  if (history.at(-1) === null) return { before, current, state, curves: null, fallback: false };
  const all = personalForecast(history, remaining).curves.iidEmpirical;
  const recentFit = personalForecast(recentDays, remaining);
  if (recentFit.reason && recentFit.reason !== 'NO_OBSERVED_AMOUNT') throw new Error(recentFit.reason);
  const recent = recentFit.curves?.iidEmpirical ?? all;
  const switched = state === 'slower' ? recent : all;
  const blend = state === 'slower' ? all.map((p, d) => (p + recent[d]) / 2) : all;
  return { before, current, state, curves: { all, recent, switched, blend },
    fallback: !recentFit.curves };
}

export function scheduledOrigins(length, periods) {
  const origins = [];
  let previousEnd = 0;
  for (const [start, end] of periods ?? [[0, length]]) {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < previousEnd || start >= end || end > length) {
      throw new Error('Expected ordered disjoint recording periods');
    }
    for (let origin = start + 2 * HORIZON; origin + HORIZON <= end; origin += HORIZON) origins.push(origin);
    previousEnd = end;
  }
  return origins;
}

export function diaryRows(people, onlyOrigin, periods) {
  const rows = [];
  for (const [person, days] of people) {
    const origins = onlyOrigin === undefined ? scheduledOrigins(days.length, periods) : [onlyOrigin];
    for (const origin of origins) {
      if (!Number.isInteger(origin) || origin < 2 * HORIZON || origin + HORIZON > days.length) {
        throw new Error('Origin needs 28 days of history and 14 days of follow-up');
      }
      const forecast = forecastSlowdown(days.slice(0, origin));
      if (forecast) {
        const arrivals = arrivalSupport(days.slice(origin, origin + HORIZON), remaining);
        rows.push({ person, origin, ...forecast, arrivals });
      }
    }
  }
  return rows;
}
