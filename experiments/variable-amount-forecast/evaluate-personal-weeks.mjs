import { pathToFileURL } from 'node:url';
import { possibleArrivalDays, quantileDay, rps } from './evaluate.mjs';
import { HORIZON } from './forecast.mjs';
import { forecastWeeks, recentReference, variability } from './personal-weeks.mjs';
import { readRelease } from './study-p80.mjs';

const models = ['base', 'pooled', 'neighbor', 'recent'];
const mean = xs => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
const round = x => x === null ? null : Number(x.toFixed(6));
const average = xs => round(mean(xs));
const bounds = xs => [Math.min(...xs), Math.max(...xs)];
const averageBounds = pairs => [0, 1].map(i => average(pairs.map(p => p[i])));

// Sample participants, once per origin. With unobserved outcomes bootstrap each endpoint
// of the paired difference, keeping each person's two endpoints together.
function bootstrap(pairs) {
  if (pairs.length < 10) return null;
  let seed = 3521202;
  const lower = [], upper = [];
  for (let b = 0; b < 2000; b++) {
    let lo = 0, hi = 0;
    for (let i = 0; i < pairs.length; i++) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      const pair = pairs[Math.floor(seed / 2 ** 32 * pairs.length)];
      lo += pair[0];
      hi += pair[1];
    }
    lower.push(lo / pairs.length);
    upper.push(hi / pairs.length);
  }
  return [round(lower.sort((a, b) => a - b)[49]), round(upper.sort((a, b) => a - b)[1949])];
}

function summarize(cases) {
  const issued = cases.filter(row => !row.forecast.reason);
  const complete = issued.filter(row => row.actualMinutes !== null);
  const metrics = {};
  for (const name of models) {
    const hits = [0, 0];
    let p80Dates = 0;
    for (const row of issued) {
      const q = quantileDay(row.forecast[name].cdf, 0.8);
      if (q === null) continue;
      p80Dates++;
      hits[0] += Number(row.arrivals.at(-1) <= q);
      hits[1] += Number(row.arrivals[0] <= q);
    }
    const errors = complete.map(row => Math.abs(row.forecast[name].minutes - row.actualMinutes));
    metrics[name] = { rps: averageBounds(issued.map(row => bounds(row.scores[name]))), p80Dates, hits,
      weekMaeMinutes: average(errors) };
  }
  const comparisons = {};
  for (const [model, reference] of [['neighbor', 'base'], ['pooled', 'base'], ['neighbor', 'pooled'], ['neighbor', 'recent']]) {
    const pairs = issued.map(row => bounds(row.scores[model].map((v, i) => v - row.scores[reference][i])));
    const minutePairs = complete.map(row => {
      const d = Math.abs(row.forecast[model].minutes - row.actualMinutes) -
        Math.abs(row.forecast[reference].minutes - row.actualMinutes);
      return [d, d];
    });
    const deltas = minutePairs.map(p => p[0]);
    comparisons[model + '-' + reference] = { deltaRps: averageBounds(pairs), bootstrapRps: bootstrap(pairs),
      deltaWeekMae: average(deltas), bootstrapWeekMae: bootstrap(minutePairs),
      weekBetter: deltas.filter(d => d < -1e-8).length, weekWorse: deltas.filter(d => d > 1e-8).length };
  }
  return { people: cases.length, issued: issued.length, fallback: issued.filter(row => !row.forecast.blocks).length,
    fullyObservedWeek: complete.length, metrics, comparisons };
}

export function evaluateWeeks(diaries, origin, historyDays, remaining) {
  if (historyDays < 7 || historyDays > origin) throw new Error('Invalid history window');
  const cases = [];
  for (const days of diaries) {
    if (days.length < origin + HORIZON) throw new Error('Incomplete study calendar');
    const history = days.slice(origin - historyDays, origin);
    const forecast = forecastWeeks(history, remaining);
    const row = { group: variability(history), forecast };
    if (!forecast.reason) {
      forecast.recent = recentReference(history, remaining, forecast.base);
      const future = days.slice(origin, origin + HORIZON);
      row.arrivals = possibleArrivalDays(future, remaining);
      row.scores = Object.fromEntries(models.map(m => [m, row.arrivals.map(day => rps(forecast[m].cdf, day))]));
      const week = future.slice(0, 7);
      row.actualMinutes = week.includes(null) ? null : week.reduce((n, x) => n + x, 0);
    }
    cases.push(row);
  }
  return { origin, historyDays, remaining, all: summarize(cases),
    ...Object.fromEntries(['high', 'lower', 'insufficient'].map(g => [g, summarize(cases.filter(row => row.group === g))])) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3) throw new Error('Usage: evaluate-personal-weeks.mjs <data_project2.RData>');
  const release = readRelease('liborius', process.argv[2], 'recordedHoursOnly');
  const scenarios = [];
  for (const origin of [112, 140]) {
    for (const historyDays of [84, 28]) {
      for (const remaining of [600, 180]) {
        scenarios.push(evaluateWeeks(release.diaries.values(), origin, historyDays, remaining));
      }
    }
  }
  console.log(JSON.stringify({ protocol: 'personal-weeks-v1', participants: release.diaries.size, scenarios }));
}
