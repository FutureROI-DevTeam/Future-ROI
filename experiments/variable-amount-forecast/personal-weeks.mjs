import { HORIZON } from './forecast.mjs';
import { personalForecast } from './personal.mjs';

const WEEK = 7;
const PRIOR = 4;
const K = 8;
const sum = values => values.reduce((total, value) => total + value, 0);
const mean = values => sum(values) / values.length;

function quantile(sorted, probability) {
  const index = (sorted.length - 1) * probability;
  const low = Math.floor(index);
  return sorted[low] + (sorted[Math.ceil(index)] - sorted[low]) * (index - low);
}

export function variability(history) {
  const positive = history.filter(x => x > 0).sort((a, b) => a - b);
  if (positive.length < 6) return 'insufficient';
  return quantile(positive, 0.75) >= 2 * quantile(positive, 0.25) ? 'high' : 'lower';
}

function features(week) {
  const known = week.filter(x => x !== null);
  if (known.length < 4 || week.at(-1) === null) return null;
  const scale = value => Math.log2(1 + value / 60);
  const positive = known.filter(x => x > 0).map(scale).sort((a, b) => a - b);
  return [positive.length / known.length, positive.length ? quantile(positive, 0.5) : 0,
    positive.length ? quantile(positive, 0.75) - quantile(positive, 0.25) : 0,
    mean(week.slice(-3).filter(x => x !== null).map(scale))];
}

// A case ends at the query origin at the latest. The query's future is never passed in.
function trainingBlocks(history, query, remaining, followup = HORIZON) {
  const blocks = [];
  for (let end = WEEK; end + followup <= history.length; end++) {
    const x = features(history.slice(end - WEEK, end));
    const future = history.slice(end, end + followup);
    if (!x || future.includes(null)) continue;
    const phase = (history.length - end) % WEEK;
    const distance = (Math.min(phase, WEEK - phase) / 3) ** 2 +
      sum(x.map((value, i) => (value - query[i]) ** 2));
    let total = 0;
    const block = { distance, minutes: sum(future.slice(0, WEEK)) };
    if (followup === HORIZON) {
      const hit = future.findIndex(amount => (total += amount) >= remaining);
      block.crossing = hit < 0 ? HORIZON + 1 : hit + 1;
    }
    blocks.push(block);
  }
  return blocks.sort((a, b) => a.distance - b.distance);
}

// Both block models give the same total weight to experience. Only the selection changes.
function blendMinutes(priorMinutes, blocks, weights) {
  const amounts = [[priorMinutes, PRIOR], ...blocks.map((b, j) => [b.minutes, weights[j]])];
  amounts.sort((a, b) => a[0] - b[0]);
  let cumulative = 0;
  const half = (PRIOR + sum(weights)) / 2;
  return amounts.find(([, weight]) => (cumulative += weight) + 1e-10 >= half)[0];
}

function blend(base, blocks, weights) {
  if (!blocks.length) return base;
  const totalWeight = PRIOR + sum(weights);
  const cdf = base.cdf.map((p, i) => (PRIOR * p +
    sum(blocks.map((b, j) => b.crossing <= i + 1 ? weights[j] : 0))) / totalWeight);
  return { cdf, minutes: blendMinutes(base.minutes, blocks, weights) };
}

function nearestWeights(blocks) {
  if (!blocks.length) return [];
  const k = Math.min(K, blocks.length);
  const cutoff = blocks[k - 1].distance;
  const closer = blocks.filter(b => b.distance < cutoff).length;
  const tied = blocks.filter(b => b.distance === cutoff).length;
  return blocks.map(b => b.distance < cutoff ? 1 : b.distance === cutoff ? (k - closer) / tied : 0);
}

export function forecastWeeks(history, remaining, { compareReinforcements = false } = {}) {
  const prediction = personalForecast(history, remaining);
  if (prediction.reason) return { reason: prediction.reason };
  const base = { cdf: prediction.curves.iidEmpirical, minutes: WEEK * mean(history.filter(x => x !== null)) };
  const query = features(history.slice(-WEEK));
  const blocks = query ? trainingBlocks(history, query, remaining) : [];
  const weights = nearestWeights(blocks);
  const pooled = blend(base, blocks, blocks.map(() => Math.min(K, blocks.length) / blocks.length));
  const neighbor = blend(base, blocks, weights);
  const result = { base, blocks: blocks.length, pooled, neighbor };
  if (!compareReinforcements) return result;
  const recent = recentReference(history, remaining, base);
  const anchored = blend(recent, blocks, weights);
  const weekly = query ? trainingBlocks(history, query, remaining, WEEK) : [];
  const weeklyWeights = nearestWeights(weekly);
  // Seven observed future days label only minutes. Dates still use complete 14-day paths.
  return { ...result, recent, anchored, weekBlocks: weekly.length,
    separated: { cdf: neighbor.cdf, minutes: blendMinutes(base.minutes, weekly, weeklyWeights) },
    combined: { cdf: anchored.cdf, minutes: blendMinutes(recent.minutes, weekly, weeklyWeights) } };
}

// Diagnostic reference: a short individual history for the date, and a four-week
// median for minutes. It makes no attempt to find similar weeks.
export function recentReference(history, remaining, base) {
  const recent = history.slice(-28);
  const cdf = recent.length === history.length ? base.cdf :
    personalForecast(recent, remaining).curves?.iidEmpirical ?? base.cdf;
  const totals = [];
  for (let end = recent.length; end >= WEEK; end -= WEEK) {
    const week = recent.slice(end - WEEK, end);
    if (!week.includes(null)) totals.push(sum(week));
  }
  const minutes = totals.length ? quantile(totals.sort((a, b) => a - b), 0.5) :
    WEEK * mean(recent.filter(x => x !== null));
  return { cdf, minutes };
}
