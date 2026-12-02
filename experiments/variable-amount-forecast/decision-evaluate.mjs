import { pathToFileURL } from 'node:url';
import { blockForecast } from './decision-block.mjs';
import { arrivalSupport, assess } from './decision-score.mjs';
import { calendar, forecastMarkov, HORIZON, PLAN } from './forecast.mjs';
import { personalForecast } from './personal.mjs';
import { forecastWeeks, variability } from './personal-weeks.mjs';
import { restPaceForecast } from './rest-pace.mjs';
import { readRelease, splitRelease } from './study-p80.mjs';

const tasks = { actual: { target: 600, fixed: null }, plan: { target: 180, fixed: PLAN } };
const blocks = ['paired', 'independentAmounts', 'independentDays', 'repeat'];
const dates = calendar('2000-01-01'); // M1 uses adjacent local dates only.

function predictWindow(history, origin, task) {
  const { target, fixed } = tasks[task];
  const fit = blockForecast(history, target, fixed);
  if (fit.reason) return fit;
  const { curves } = fit;
  const iid = personalForecast(history, target);
  curves.iid = fixed ? iid.curves.iidPlan : iid.curves.iidEmpirical;
  if (!fixed) {
    curves.neighbor = forecastWeeks(history, target).neighbor.cdf;
    curves.streak = restPaceForecast(history, target).streak.cdf;
  }
  const m1 = forecastMarkov(dates.date(origin - history.length), history, target);
  if (m1.reason) return { ...fit, m1Reason: m1.reason };
  const key = fixed ? 'm1Plan' : 'm1Empirical';
  curves.m1 = m1.curves[key];
  return { ...fit, quantiles: { m1: m1.fixedQuantiles[key] } };
}

function summarizeTask(rows, origins, task) {
  const eligible = rows.filter(r => !r.reason);
  const common = eligible.filter(r => !r.m1Reason);
  const names = [...blocks, 'iid', ...(task === 'actual' ? ['neighbor', 'streak'] : [])];
  const withM1 = [...names, 'm1'];
  const extra = eligible.filter(r => r.m1Reason);
  return { common: assess(common, withM1), additional: assess(extra, names),
    high: assess(common.filter(r => r.high), withM1),
    byOrigin: Object.fromEntries(origins.map(o => [o, assess(common.filter(r => r.origin === o), withM1)])),
    completedBy14: {
      yes: common.filter(r => r.arrivals.at(-1) <= HORIZON).length,
      no: common.filter(r => r.arrivals[0] > HORIZON).length,
      unknown: common.filter(r => r.arrivals[0] <= HORIZON && r.arrivals.at(-1) > HORIZON).length },
    weekCounts: Array.from({ length: 5 }, (_, count) => common.filter(r => r.blocks === count).length) };
}

function census(diaries, windows) {
  const transitions = [0, 0, 0, 0]; // DD, DS, SD, SS
  const unique = new Map();
  const observedAmounts = new Map();
  let futureUnknown = 0, completeFollowup = 0, originUnknown = 0, noPositive = 0;
  const m1Unavailable = {};
  for (const w of windows) {
    if (w.reason === 'UNKNOWN_ORIGIN') originUnknown++;
    if (w.reason === 'NO_OBSERVED_AMOUNT') noPositive++;
    if (w.m1Reason) m1Unavailable[w.m1Reason] = (m1Unavailable[w.m1Reason] ?? 0) + 1;
    if (w.reason || w.m1Reason) continue;
    if (!unique.has(w.person)) unique.set(w.person, new Set());
    futureUnknown += w.future.filter(x => x === null).length;
    completeFollowup += Number(!w.future.includes(null));
    for (let i = 1; i < w.history.length; i++) {
      const [prev, current] = [w.history[i - 1], w.history[i]];
      if (prev === null || current === null) continue;
      const endDay = w.origin - w.history.length + i;
      if (!unique.get(w.person).has(endDay) && current > 0) {
        if (!observedAmounts.has(w.person)) observedAmounts.set(w.person, [[], []]);
        observedAmounts.get(w.person)[Number(prev === 0)].push(current);
      }
      unique.get(w.person).add(endDay);
      transitions[2 * Number(prev === 0) + Number(current === 0)]++;
    }
  }
  const mean = xs => xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null;
  const pairedPeople = [...observedAmounts.values()].filter(([a, b]) => a.length && b.length);
  const differences = pairedPeople.map(([afterDone, afterSkip]) => mean(afterSkip) - mean(afterDone));
  return { participants: diaries.size, eligibleOrigins: windows.length, originUnknown, noPositive, m1Unavailable,
    positiveMinutesAfterSkipMinusAfterDone: { pairedPeople: differences.length, average: mean(differences),
      higher: differences.filter(x => x > 0).length, lower: differences.filter(x => x < 0).length },
    commonTransitionsDD_DS_SD_SS: transitions, uniqueTransitionDates: [...unique.values()].reduce((n, s) => n + s.size, 0),
    commonFutureUnknown: futureUnknown, commonCompleteFollowup: completeFollowup };
}

export function evaluateDiaries(diaries, origins, historyDays) {
  if (!(diaries instanceof Map) || !Number.isSafeInteger(historyDays) || historyDays < 1 || historyDays > 28 ||
      !origins.length || new Set(origins).size !== origins.length) throw new Error('Invalid cohort or windows');
  const rows = { actual: [], plan: [] };
  for (const [person, diary] of diaries) {
    for (const origin of origins) {
      if (!Number.isInteger(origin) || origin < historyDays || diary.length < origin + HORIZON) {
        throw new Error('Follow-up calendar too short or invalid origin');
      }
      const history = diary.slice(origin - historyDays, origin);
      const high = variability(history) === 'high';
      const forecast = Object.fromEntries(Object.keys(tasks).map(t => [t, predictWindow(history, origin, t)]));
      const future = diary.slice(origin, origin + HORIZON);
      for (const [task, config] of Object.entries(tasks)) {
        rows[task].push({ person, origin, high, history, future, ...forecast[task],
          arrivals: arrivalSupport(future, config.target, config.fixed) });
      }
    }
  }
  return { participants: diaries.size, origins, historyDays, data: census(diaries, rows.actual),
    tasks: Object.fromEntries(Object.entries(rows).map(([task, cases]) => [task, summarizeTask(cases, origins, task)])) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4) throw new Error('Usage: decision-evaluate.mjs <Liborius.RData> <Theobald.RData>');
  const [libPath, theoPath] = process.argv.slice(2);
  const origins = [84, 98, 112, 126, 140];
  const lib = readRelease('liborius', libPath, 'recordedHoursOnly');
  const sensitivity = readRelease('liborius', libPath, 'unknownMorningOnly');
  const external = splitRelease(readRelease('longer', theoPath, 'recordedHoursOnly')).holdout;
  const changedDays = [...lib.diaries].reduce((sum, [id, days]) =>
    sum + days.filter((x, i) => x === 0 && sensitivity.diaries.get(id)[i] === null).length, 0);
  console.log(JSON.stringify({ protocol: 'decision-week-path-v1', changedDays,
    liborius: evaluateDiaries(lib.diaries, origins, 28),
    uncertainZeros: evaluateDiaries(sensitivity.diaries, origins, 28),
    theobald: evaluateDiaries(new Map(external.entries()), [16], 16) }));
}
