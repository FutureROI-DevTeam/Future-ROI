import { arrivalSupport } from './decision-score.mjs';
import { HORIZON, checkAmounts } from './forecast.mjs';

const target = 600;

export function directHistory(history) {
  checkAmounts(history, 'history');
  const recent = history.slice(-21);
  const windows = recent.length - HORIZON + 1;
  if (windows < 1) throw new Error('A complete 14-day calendar window is required');
  let x = 0;
  const empirical = Array(HORIZON).fill(0);
  for (let start = 0; start < windows; start++) {
    const arrivals = arrivalSupport(recent.slice(start, start + HORIZON), target);
    const first = arrivals[0], last = arrivals.at(-1);
    x += (first + last) / 2;
    for (let i = 0; i < HORIZON; i++) {
      empirical[i] += (Number(first <= i + 1) + Number(last <= i + 1)) / 2;
    }
  }
  return { x: x / windows, empirical: empirical.map(sum => sum / windows) };
}

// In increasing x order, pool adjacent blocks whenever their estimated probability rises.
function decreasingFit(groups, model, day) {
  const blocks = [];
  for (const [i, group] of groups.entries()) {
    let weight = group.weight;
    let sum = group[model][day];
    while (blocks.length && blocks.at(-1).mean < sum / weight) {
      const previous = blocks.pop();
      sum += previous.sum;
      weight += previous.weight;
    }
    blocks.push({ end: i, sum, weight, mean: sum / weight });
  }
  const values = Array(groups.length);
  let first = 0;
  for (const block of blocks) {
    values.fill(block.mean, first, block.end + 1);
    first = block.end + 1;
  }
  return values;
}

export function fitDirect(examples) {
  if (!examples.length) throw new Error('At least one training example is required');
  const grouped = new Map();
  for (const { x, arrivals, weight } of examples) {
    if (!Number.isFinite(x) || !Number.isFinite(weight) || weight <= 0 ||
        !Array.isArray(arrivals) || !arrivals.length || arrivals.some((day, i) =>
          !Number.isInteger(day) || day < 1 || day > HORIZON + 1 || (i > 0 && day <= arrivals[i - 1]))) {
      throw new Error('Expected a finite feature, positive weight and sorted feasible days');
    }
    if (!grouped.has(x)) grouped.set(x, {
      x, weight: 0, direct: Array(HORIZON).fill(0), middle: Array(HORIZON).fill(0),
    });
    const group = grouped.get(x);
    group.weight += weight;
    for (let i = 0; i < HORIZON; i++) {
      const possible = Number(arrivals[0] <= i + 1), definite = Number(arrivals.at(-1) <= i + 1);
      group.direct[i] += weight * definite;
      group.middle[i] += weight * (possible + definite) / 2;
    }
  }
  const groups = [...grouped.values()].sort((a, b) => a.x - b.x);
  const fits = {};
  for (const model of ['direct', 'middle']) {
    fits[model] = Array.from({ length: HORIZON }, (_, i) => decreasingFit(groups, model, i));
  }
  return function predict(x) {
    if (!Number.isFinite(x)) throw new Error('Expected a finite prediction feature');
    let left = 0, right = groups.length - 1;
    while (right - left > 1) {
      const mid = Math.floor((left + right) / 2);
      if (groups[mid].x <= x) left = mid;
      else right = mid;
    }
    const span = groups[right].x - groups[left].x;
    const mix = span > 0 ? Math.min(1, Math.max(0, (x - groups[left].x) / span)) : 0;
    const interpolate = day => (1 - mix) * day[left] + mix * day[right];
    return { direct: fits.direct.map(interpolate), middle: fits.middle.map(interpolate) };
  };
}
