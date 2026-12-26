import { checkAmounts, crossingWeights, HORIZON, REMAINING } from './forecast.mjs';

const HALF_LIFE = 14;
const PRIOR_DAYS = 4;
const ACTIVE = 0, ONE_REST = 1, LONG_REST = 2, UNKNOWN = 3;

// State immediately before day i. One zero following an unknown could be part
// of a longer rest. Two consecutive zeros establish LONG_REST without a third day.
function previousState(history, i) {
  if (history[i - 1] > 0) return ACTIVE;
  if (history[i - 1] !== 0) return UNKNOWN;
  if (history[i - 2] > 0) return ONE_REST;
  return history[i - 2] === 0 ? LONG_REST : UNKNOWN;
}

export function irregularGaps(history) {
  checkAmounts(history, 'history');
  const gaps = [];
  let lastActive = null;
  for (const [i, amount] of history.entries()) {
    if (amount === null) lastActive = null;
    if (amount > 0) {
      if (lastActive !== null) gaps.push(i - lastActive - 1);
      lastActive = i;
    }
  }
  if (gaps.length < 6) return false;
  gaps.sort((a, b) => a - b);
  const quantile = p => {
    const index = (gaps.length - 1) * p;
    const low = Math.floor(index);
    return gaps[low] + (gaps[Math.ceil(index)] - gaps[low]) * (index - low);
  };
  return quantile(0.75) - quantile(0.25) >= 2;
}

function countCdf(start, rates, reachedByCount) {
  const empty = () => rates.map(() => new Float64Array(HORIZON + 1));
  let counts = empty();
  counts[start][0] = 1;
  const cdf = [];
  for (let day = 1; day <= HORIZON; day++) {
    const next = empty();
    let reached = 0;
    for (const [state, p] of rates.entries()) {
      // At a valid origin UNKNOWN means that the latest day was a known zero.
      // A second zero tomorrow therefore establishes a rest of at least two days.
      const afterRest = state === ACTIVE ? ONE_REST : LONG_REST;
      for (let n = 0; n < day; n++) {
        const mass = counts[state][n];
        const study = mass * p, rest = mass * (1 - p);
        next[ACTIVE][n + 1] += study;
        next[afterRest][n] += rest;
        reached += study * reachedByCount[n + 1] + rest * reachedByCount[n];
      }
    }
    counts = next;
    cdf.push(Math.min(1, reached));
  }
  return cdf;
}

export function restPaceForecast(history, remaining = REMAINING) {
  checkAmounts(history, 'history');
  if (!Number.isSafeInteger(remaining) || remaining < 1) throw new Error('remaining must be positive integer minutes');
  if (history.at(-1) === null) return { reason: 'UNKNOWN_ORIGIN' };
  const lastPositive = history.findLastIndex(x => x > 0);
  if (lastPositive < 0) return { reason: 'NO_OBSERVED_AMOUNT' };

  let active = 0, observed = 0, positiveWeight = 0;
  const transitions = [ACTIVE, ONE_REST, LONG_REST].map(() => ({ active: 0, observed: 0 }));
  const amounts = new Map();
  for (const [i, amount] of history.entries()) {
    if (amount === null) continue;
    const weight = 2 ** ((i - history.length + 1) / HALF_LIFE);
    observed += weight;
    if (amount > 0) {
      active += weight;
      // The common rescaling cancels on normalization, including when every
      // positive example is very far from today's calendar date.
      const positiveDayWeight = 2 ** ((i - lastPositive) / HALF_LIFE);
      amounts.set(amount, (amounts.get(amount) ?? 0) + positiveDayWeight);
      positiveWeight += positiveDayWeight;
    }
    const state = previousState(history, i);
    if (state !== UNKNOWN) {
      transitions[state].observed += weight;
      if (amount > 0) transitions[state].active += weight;
    }
  }
  const pooled = (active + 1) / (observed + 2);
  const rates = transitions.map(t => (t.active + PRIOR_DAYS * pooled) / (t.observed + PRIOR_DAYS));
  rates.push(pooled);
  const law = [...amounts].map(([amount, weight]) => [amount, weight / positiveWeight]);
  const reachedByCount = [0];
  for (const mass of crossingWeights(law, remaining, HORIZON)) {
    reachedByCount.push(reachedByCount.at(-1) + mass);
  }
  const start = previousState(history, history.length);
  return {
    weighted: { cdf: countCdf(start, rates.map(() => pooled), reachedByCount) },
    streak: { cdf: countCdf(start, rates, reachedByCount) },
  };
}
