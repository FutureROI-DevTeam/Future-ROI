import { checkAmounts, crossingWeights, empiricalLaw, HORIZON } from './forecast.mjs';
import { personalForecast } from './personal.mjs';

const WEEK = 7;
const names = ['paired', 'independentAmounts', 'independentDays', 'repeat'];
const zeros = () => Array(HORIZON).fill(0);

function iidDays(rate, reachedByCount) {
  let counts = [1];
  return Array.from({ length: HORIZON }, () => {
    const next = Array(counts.length + 1).fill(0);
    for (const [k, mass] of counts.entries()) {
      next[k] += mass * (1 - rate);
      next[k + 1] += mass * rate;
    }
    counts = next;
    return counts.reduce((sum, mass, k) => sum + mass * reachedByCount[k], 0);
  });
}

// Draw two calendar-aligned past weeks with replacement. Enumerating them gives
// the exact model probabilities, including non-arrival, with at most 16 paths.
export function blockForecast(history, remaining, fixedAmount = null) {
  checkAmounts(history, 'history');
  if (!Number.isSafeInteger(remaining) || remaining < 1 ||
      (fixedAmount !== null && (!Number.isSafeInteger(fixedAmount) || fixedAmount < 1))) {
    throw new Error('Expected positive integer target and optional fixed amount');
  }
  const recent = history.slice(-28);
  if (recent.at(-1) === null) return { reason: 'UNKNOWN_ORIGIN' };
  if (!recent.some(x => x > 0)) return { reason: 'NO_OBSERVED_AMOUNT' };
  const observed = fixedAmount === null ? recent : recent.map(x => x > 0 ? fixedAmount : x);
  const weeks = [];
  for (let end = observed.length; end >= WEEK; end -= WEEK) {
    const week = observed.slice(end - WEEK, end);
    if (!week.includes(null)) weeks.push(week);
  }
  if (!weeks.length) {
    const cdf = personalForecast(observed, remaining).curves.iidEmpirical;
    return { blocks: 0, curves: Object.fromEntries(names.map(k => [k, cdf])) };
  }

  const days = weeks.flat();
  const positives = days.filter(x => x > 0);
  const reachedByCount = [0];
  for (const mass of crossingWeights(empiricalLaw(positives), remaining, HORIZON)) {
    reachedByCount.push(reachedByCount.at(-1) + mass);
  }
  const paired = zeros(), independentAmounts = zeros(), repeat = zeros();
  const paths = weeks.length ** 2;
  for (const first of weeks) {
    for (const second of weeks) {
      let minutes = 0, count = 0;
      for (const [i, amount] of [...first, ...second].entries()) {
        minutes += amount;
        count += Number(amount > 0);
        paired[i] += Number(minutes >= remaining) / paths;
        independentAmounts[i] += reachedByCount[count] / paths;
        if (first === weeks[0] && second === weeks[0]) repeat[i] = Number(minutes >= remaining);
      }
    }
  }
  return { blocks: weeks.length, curves: { paired, independentAmounts, repeat,
    independentDays: iidDays(positives.length / days.length, reachedByCount) } };
}
