import { pathToFileURL } from 'node:url';
import { commonDates, summarize } from './evaluate-personal-weeks.mjs';
import { possibleArrivalDays, rps } from './evaluate.mjs';
import { HORIZON } from './forecast.mjs';
import { recentReference, variability } from './personal-weeks.mjs';
import { personalForecast } from './personal.mjs';
import { irregularGaps, restPaceForecast } from './rest-pace.mjs';
import { readRelease, splitRelease } from './study-p80.mjs';

const remaining = 600;
const models = ['recent', 'weighted', 'streak'];
const pairs = [['streak', 'recent'], ['weighted', 'recent'], ['streak', 'weighted']];

function scoreDiary(days, origin, historyDays) {
  if (days.length < origin + HORIZON) throw new Error('Incomplete study calendar');
  const history = days.slice(origin - historyDays, origin);
  const base = personalForecast(history, remaining);
  const candidate = restPaceForecast(history, remaining);
  if (base.reason !== candidate.reason) throw new Error('Forecast eligibility differs');
  const row = { high: variability(history) === 'high', irregular: irregularGaps(history) };
  if (base.reason) return { ...row, forecast: { reason: base.reason } };
  const { cdf } = recentReference(history, remaining, { cdf: base.curves.iidEmpirical });
  const forecast = { recent: { cdf }, weighted: candidate.weighted, streak: candidate.streak };
  const future = days.slice(origin, origin + HORIZON);
  const arrivals = possibleArrivalDays(future, remaining);
  const scores = Object.fromEntries(models.map(name => [name, arrivals.map(day => rps(forecast[name].cdf, day))]));
  return { ...row, forecast, arrivals, scores };
}

function summarizeGroup(rows) {
  const issued = rows.filter(row => !row.forecast.reason);
  return { ...summarize(rows, models, pairs, { arrivalOnly: true }), commonP80: {
    recentVsStreak: commonDates(issued, 'recent', 'streak'),
    weightedVsStreak: commonDates(issued, 'weighted', 'streak'),
  } };
}

export function evaluateRestPace(diaries, origin, historyDays) {
  if (historyDays < 1 || historyDays > origin) throw new Error('Invalid history window');
  const rows = Array.from(diaries, days => scoreDiary(days, origin, historyDays));
  return { origin, historyDays, all: summarizeGroup(rows),
    high: summarizeGroup(rows.filter(row => row.high)),
    irregular: summarizeGroup(rows.filter(row => row.irregular)) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4) throw new Error('Usage: evaluate-rest-pace.mjs <data_project2.RData> <longer.RData>');
  const policy = 'recordedHoursOnly';
  const liborius = readRelease('liborius', process.argv[2], policy);
  const theobald = splitRelease(readRelease('longer', process.argv[3], policy)).holdout;
  console.log(JSON.stringify({ protocol: 'rest-pace-v1', restPolicy: policy, remainingMinutes: remaining,
    horizonDays: HORIZON,
    liborius: [91, 105, 119, 133].map(origin => evaluateRestPace(liborius.diaries.values(), origin, 84)),
    theobaldHoldout: evaluateRestPace(theobald, 16, 16) }));
}
