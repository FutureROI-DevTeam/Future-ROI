import { calendar, checkAmounts, HORIZON } from './forecast.mjs';
import { forecastSlowdown } from './slowdown.mjs';

export function canonicalInstant(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) {
    throw new Error('Expected an ISO UTC instant with milliseconds');
  }
  return value;
}

export function localDay(instant, timeZone) {
  canonicalInstant(instant);
  if (typeof timeZone !== 'string' || !timeZone.length) throw new Error('Expected a time zone');
  const parts = new Intl.DateTimeFormat('en', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(instant));
  const part = type => parts.find(p => p.type === type).value;
  return [part('year'), part('month'), part('day')].join('-');
}

export function validOrigin(origin) {
  return Number.isSafeInteger(origin) && origin >= 84 && (origin - 84) % HORIZON === 0;
}

const statuses = new Set(['unavailable', 'noRestriction', 'unreported']);

function upcomingFlags(plans, asOf, dates) {
  if (!Array.isArray(plans)) throw new Error('Expected a plan history (empty array for unreported)');
  const latest = new Map(), versions = new Set();
  for (const { day, recordedAt, status } of plans) {
    canonicalInstant(recordedAt);
    if (recordedAt > asOf) continue;
    if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('Invalid plan date');
    calendar(day);
    if (!statuses.has(status)) throw new Error('Unknown plan status');
    if (!dates.includes(day)) continue;
    const version = day + '/' + recordedAt;
    if (versions.has(version)) throw new Error('Duplicate plan version');
    versions.add(version);
    if (!latest.has(day) || latest.get(day).recordedAt < recordedAt) latest.set(day, { recordedAt, status });
  }
  return dates.map(day => latest.get(day)?.status ?? 'unreported');
}

export function availabilityCurves(all, recent, flags) {
  const fixed = all.map((p, i) => (p + recent[i]) / 2);
  let opportunities = 0;
  const planned = flags.map(flag => {
    if (flag !== 'unavailable') opportunities++;
    return opportunities ? fixed[opportunities - 1] : 0;
  });
  return { all, fixed, planned };
}

export function freezeAvailability({ person, asOf, timeZone, history, plans }) {
  if (typeof person !== 'string' || !person.trim()) throw new Error('Expected a participant ID');
  checkAmounts(history, 'history');
  if (!validOrigin(history.length)) throw new Error('Expected an origin on day 84, 98, ...');
  const day = calendar(localDay(asOf, timeZone));
  const dates = Array.from({ length: HORIZON }, (_, i) => day.date(i + 1));
  const flags = upcomingFlags(plans, asOf, dates);
  const baseline = forecastSlowdown(history);
  const eligible = baseline?.state === 'slower';
  let curves = null;
  if (eligible && baseline.curves) {
    const { all, recent } = baseline.curves;
    curves = availabilityCurves(all, recent, flags);
  }
  return { person, asOf, timeZone, origin: history.length, dates, flags, eligible, curves };
}
