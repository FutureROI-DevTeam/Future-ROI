import { HORIZON } from './forecast.mjs';

function checkCdf(cdf) {
  if (!Array.isArray(cdf) || cdf.length !== HORIZON || cdf.some((p, i) =>
    !Number.isFinite(p) || p < -1e-10 || p > 1 + 1e-10 || (i && p < cdf[i - 1] - 1e-10))) {
    throw new Error('Expected a 14-day cumulative probability distribution');
  }
}

export function lossTerms(all, recent, arrivals) {
  checkCdf(all);
  checkCdf(recent);
  if (!Array.isArray(arrivals) || !arrivals.length ||
      arrivals.some(t => !Number.isInteger(t) || t < 1 || t > HORIZON + 1)) {
    throw new Error('Expected feasible first arrival days from 1 to 15');
  }
  const delta = recent.map((p, i) => p - all[i]);
  const quadratic = delta.reduce((sum, change) => sum + change * change, 0) / HORIZON;
  // All outcomes share the quadratic coefficient. For w >= 0 the worst excess
  // loss therefore uses the largest linear coefficient among feasible outcomes.
  const slopes = arrivals.map(t => 2 * delta.reduce((sum, change, i) =>
    sum + change * (all[i] - Number(t <= i + 1)), 0) / HORIZON);
  return { quadratic, linear: Math.max(...slopes) };
}

export function fitWeight(examples) {
  let largestWeight = 0;
  for (const { quadratic, linear, weight } of examples) {
    if (!Number.isFinite(quadratic) || quadratic < 0 || !Number.isFinite(linear) ||
        !Number.isFinite(weight) || weight <= 0) throw new Error('Invalid weighted loss terms');
    largestWeight = Math.max(largestWeight, weight);
  }
  let curvature = 0, slope = 0;
  for (const { quadratic, linear, weight } of examples) {
    const relative = weight / largestWeight;
    curvature += relative * quadratic;
    slope += relative * linear;
  }
  if (slope >= 0) return 0;
  if (curvature === 0) return 1;
  return Math.min(1, -slope / (2 * curvature));
}

export function mixCdf(all, recent, w) {
  checkCdf(all);
  checkCdf(recent);
  if (!Number.isFinite(w) || w < 0 || w > 1) throw new Error('Weight must be in [0, 1]');
  return all.map((p, i) => (1 - w) * p + w * recent[i]);
}
