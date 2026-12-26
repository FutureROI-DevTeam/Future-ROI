import { HORIZON, checkAmounts } from './forecast.mjs';
import { possibleArrivalDays, quantileDay, rps } from './evaluate.mjs';

const mean = xs => xs.length ? xs.reduce((total, x) => total + x, 0) / xs.length : null;
const round = x => x === null ? null : Number(x.toFixed(8));
const ends = xs => [Math.min(...xs), Math.max(...xs)];
const meanPair = xs => [0, 1].map(i => mean(xs.map(pair => pair[i])));

export function arrivalSupport(future, remaining, fixedAmount = null) {
  checkAmounts(future, 'future');
  if (future.length !== HORIZON || !Number.isSafeInteger(remaining) || remaining < 1) {
    throw new Error('Expected a 14-day future and positive target');
  }
  if (fixedAmount === null) return possibleArrivalDays(future, remaining);
  if (!Number.isSafeInteger(fixedAmount) || fixedAmount < 1) throw new Error('Invalid fixed amount');
  const needed = (BigInt(remaining) + BigInt(fixedAmount) - 1n) / BigInt(fixedAmount);
  if (needed > BigInt(HORIZON)) return [HORIZON + 1];
  const k = Number(needed), support = [];
  let done = 0, unknown = 0;
  for (const [i, amount] of future.entries()) {
    // On this day a first crossing is possible exactly when yesterday's range
    // of attainable counts contains k-1 and this day could be active.
    if (amount !== 0 && done <= k - 1 && k - 1 <= done + unknown) support.push(i + 1);
    if (amount === null) unknown++;
    else if (amount > 0) done++;
  }
  if (done < k) support.push(HORIZON + 1);
  return support;
}

function wilson(hits, n) {
  const z = 1.959963984540054, p = hits / n, adjustment = z * z / n;
  const center = (p + adjustment / 2) / (1 + adjustment);
  const half = z * Math.sqrt((p * (1 - p) + adjustment / 4) / n) / (1 + adjustment);
  return [Math.max(0, center - half), Math.min(1, center + half)];
}

function issuedDay(row, name, level) {
  const fixed = row.quantiles?.[name], key = level === 0.8 ? 'p80Days' : 'p50Days';
  return fixed && Object.hasOwn(fixed, key) ? fixed[key] : quantileDay(row.curves[name], level);
}

export function coverage(rows, name, level, onePerPerson) {
  const people = new Set(), hits = [0, 0], at = [], before = [];
  for (const row of rows) {
    const cdf = row.curves[name], q = issuedDay(row, name, level);
    if (q === null) continue;
    if (!Number.isInteger(q) || q < 1 || q > HORIZON) throw new Error('Invalid quantile day');
    people.add(row.person);
    hits[0] += Number(row.arrivals.at(-1) <= q);
    hits[1] += Number(row.arrivals[0] <= q);
    at.push(cdf[q - 1]);
    before.push(q === 1 ? 0 : cdf[q - 2]);
  }
  const finite = at.length;
  return { finite, finitePeople: people.size, finiteRate: rows.length ? round(finite / rows.length) : null,
    hits, fraction: hits.map(n => finite ? round(n / finite) : null),
    wilson95: onePerPerson && finite ? [wilson(hits[0], finite)[0], wilson(hits[1], finite)[1]].map(round) : null,
    meanCdfAt: round(mean(at)), meanCdfBefore: round(mean(before)) };
}

// Descriptive comparison on identical issued origins. The full-cohort RPS is the primary score.
function sharedP80(rows) {
  const common = rows.filter(row => issuedDay(row, 'iid', 0.8) !== null && issuedDay(row, 'm1', 0.8) !== null);
  const people = new Set(common.map(row => row.person)).size;
  const days = common.map(row => issuedDay(row, 'm1', 0.8) - issuedDay(row, 'iid', 0.8));
  const hitDifference = [0, 0];
  for (const row of common) {
    const m1 = issuedDay(row, 'm1', 0.8), iid = issuedDay(row, 'iid', 0.8);
    const [lower, upper] = ends(row.arrivals.map(d => Number(d <= m1) - Number(d <= iid)));
    hitDifference[0] += lower;
    hitDifference[1] += upper;
  }
  return { occurrences: common.length, people,
    m1Earlier: days.filter(d => d < 0).length, equal: days.filter(d => d === 0).length,
    m1Later: days.filter(d => d > 0).length, meanDayDifference: round(mean(days)), hitDifference,
    iid: coverage(common, 'iid', 0.8, people === common.length),
    m1: coverage(common, 'm1', 0.8, people === common.length) };
}

// All origins of the same person have already been averaged into one pair.
// Endpoints use identical participant draws. The interval is conditional on the chosen calendar.
export function bootstrap(pairs) {
  if (pairs.length < 2) return null;
  const lower = [], upper = [];
  let seed = 3521202;
  for (let replicate = 0; replicate < 2000; replicate++) {
    let lo = 0, hi = 0;
    for (let i = 0; i < pairs.length; i++) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      const [left, right] = pairs[Math.floor((seed / 2 ** 32) * pairs.length)];
      lo += left;
      hi += right;
    }
    lower.push(lo / pairs.length);
    upper.push(hi / pairs.length);
  }
  return [lower.sort((a, b) => a - b)[49], upper.sort((a, b) => a - b)[1949]].map(round);
}

export function assess(rows, names) {
  const grouped = new Map();
  for (const row of rows) {
    if (row.person == null || !row.arrivals.length || row.arrivals.some((d, i, a) =>
      !Number.isInteger(d) || d < 1 || d > HORIZON + 1 || (i > 0 && d <= a[i - 1]))) {
      throw new Error('Expected a participant and ordered feasible arrival days');
    }
    const scores = {};
    for (const name of names) {
      const cdf = row.curves[name];
      if (cdf?.length !== HORIZON || cdf.some((p, i) =>
        !Number.isFinite(p) || p < -1e-10 || p > 1 + 1e-10 || (i && p < cdf[i - 1] - 1e-10))) {
        throw new Error('Invalid CDF: ' + name);
      }
      scores[name] = row.arrivals.map(day => rps(cdf, day));
    }
    if (!grouped.has(row.person)) grouped.set(row.person, []);
    grouped.get(row.person).push(scores);
  }
  const groups = [...grouped.values()], onePerPerson = groups.length === rows.length;
  const models = {};
  for (const name of names) {
    const people = groups.map(records => meanPair(records.map(scores => ends(scores[name]))));
    models[name] = { rps: meanPair(people).map(round), p50: coverage(rows, name, 0.5, onePerPerson),
      p80: coverage(rows, name, 0.8, onePerPerson) };
  }
  const pairs = names.includes('paired') ? names.filter(other => other !== 'paired').map(other => ['paired', other]) : [];
  if (names.includes('independentAmounts') && names.includes('independentDays')) {
    pairs.push(['independentAmounts', 'independentDays']);
  }
  // Secondary comparisons separate simplifying the frequency model from changing its target.
  for (const [model, ref] of [['iid', 'm1'], ['repeat', 'iid'], ['streak', 'iid']]) {
    if (names.includes(model) && names.includes(ref)) pairs.push([model, ref]);
  }
  const contrasts = {};
  for (const [model, ref] of pairs) {
    // Subtract losses on the same feasible day before computing extremes.
    const people = groups.map(records => meanPair(records.map(scores =>
      ends(scores[model].map((s, i) => s - scores[ref][i])))));
    contrasts[model + '-' + ref] = { deltaRps: meanPair(people).map(round), bootstrap95: bootstrap(people) };
  }
  return { occurrences: rows.length, people: groups.length, models, contrasts,
    ...(names.includes('iid') && names.includes('m1') ? { sharedP80: sharedP80(rows) } : {}) };
}
