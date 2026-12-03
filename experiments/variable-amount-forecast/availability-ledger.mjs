import { possibleArrivalDays } from './evaluate.mjs';

// A cumulative entry constrains the study ledger, which can omit unlogged
// work. Keep this sensitivity separate from scores for self-reported activity.
export function ledgerSupport(amounts, startTotal, totals, target) {
  const daily = possibleArrivalDays(amounts, target);
  if (startTotal == null || !totals.some(n => n != null)) return { arrivals: daily, compatible: false };
  const arrivals = daily.filter(crossing => {
    let low = 0, high = 0;
    for (const [i, amount] of amounts.entries()) {
      if (amount === null) high = Infinity;
      else { low += amount; high += amount; }
      // With integer minutes and nonnegative increments every integer in
      // this interval is attainable. After crossing, its day is fixed.
      if (i + 1 < crossing) high = Math.min(high, target - 1);
      else low = Math.max(low, target);
      if (totals[i] != null) {
        const recorded = totals[i] - startTotal;
        low = Math.max(low, recorded);
        high = Math.min(high, recorded);
      }
      if (low > high) return false;
    }
    return true;
  });
  // A contradictory ledger must never silently remove an unfavourable origin.
  return arrivals.length ? { arrivals, compatible: true } : { arrivals: daily, compatible: false };
}
