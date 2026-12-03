import { canonicalInstant, localDay, validOrigin } from './availability.mjs';
import { arrivalSupport } from './decision-score.mjs';
import { calendar, HORIZON } from './forecast.mjs';
import { summarizeForecasts } from './slowdown-score.mjs';

const names = ['all', 'fixed', 'planned'];
const comparisons = [['planned', 'fixed'], ['planned', 'all']];
const statuses = new Set(['unavailable', 'noRestriction', 'unreported']);
const rate = (count, total) => total ? count / total : null;

function checkCalendar(snapshot, closedAt) {
  const { asOf, timeZone, dates, flags } = snapshot;
  if (!Array.isArray(dates) || dates.length !== HORIZON || !Array.isArray(flags) || flags.length !== HORIZON) {
    throw new Error('Expected 14 frozen dates and declaration flags');
  }
  // Increment the civil date, independent of the duration of a day in this time zone.
  const issuedDay = calendar(localDay(asOf, timeZone));
  for (let i = 0; i < HORIZON; i++) {
    if (dates[i] !== issuedDay.date(i + 1) || !statuses.has(flags[i])) {
      throw new Error('Invalid frozen local dates or declaration flags');
    }
  }
  if (localDay(closedAt, timeZone) <= dates.at(-1)) throw new Error('14-day follow-up is still open');
}

function summarize(rows) {
  return summarizeForecasts(rows, names, comparisons);
}

export function scoreAvailability(snapshots, followups, closedAt) {
  canonicalInstant(closedAt);
  if (!Array.isArray(snapshots) || !Array.isArray(followups)) throw new Error('Expected cohort arrays');
  const remaining = new Map();
  for (const followup of followups) {
    if (remaining.has(followup.person)) throw new Error('Duplicate participant follow-up');
    remaining.set(followup.person, followup);
  }
  const people = new Set(), rows = [];
  let studied = 0, zero = 0, unknown = 0;
  for (const snapshot of snapshots) {
    const { person, origin, flags, curves } = snapshot;
    if ((typeof person !== 'string' || !person.trim()) && !Number.isSafeInteger(person)) {
      throw new Error('Missing participant identifier');
    }
    if (people.has(person)) throw new Error('Duplicate participant snapshot');
    people.add(person);
    if (!validOrigin(origin)) throw new Error('Invalid scheduled origin');
    checkCalendar(snapshot, closedAt);
    if (curves !== null && (!curves || Object.keys(curves).length !== names.length ||
        !names.every(name => Array.isArray(curves[name]) && [...curves[name]].every(Number.isFinite)))) {
      throw new Error('Expected all three frozen distributions or an unissued snapshot');
    }
    const followup = remaining.get(person);
    if (!followup || followup.asOf !== snapshot.asOf) throw new Error('Missing or mismatched follow-up');
    remaining.delete(person);
    const days = followup.days;
    if (!Array.isArray(days) || days.length !== HORIZON || [...days].some(
      d => d !== null && (!Number.isSafeInteger(d) || d < 0))) throw new Error('Expected 14 follow-up amounts');
    const declaration = flags.includes('unavailable') ? 'anyUnavailable'
      : flags.includes('noRestriction') ? 'onlyNoRestriction' : 'unreported';
    for (let i = 0; i < HORIZON; i++) {
      if (flags[i] !== 'unavailable') continue;
      if (days[i] === null) unknown++;
      else if (days[i] > 0) studied++;
      else zero++;
    }
    rows.push({ person, origin, curves, declaration, arrivals: arrivalSupport(days, 600) });
  }
  if (remaining.size) throw new Error('Follow-up outside frozen cohort');

  const all = summarize(rows);
  const byDeclaration = Object.fromEntries(['anyUnavailable', 'onlyNoRestriction', 'unreported']
    .map(group => [group, summarize(rows.filter(row => row.declaration === group))]));
  const total = studied + zero + unknown;
  const unavailableDays = { total, studied, zero, unknown, studyRateAmongKnown: rate(studied, studied + zero),
    studyRateBounds: [rate(studied, total), rate(studied + unknown, total)] };
  const contrast = all.contrasts['planned-fixed'];
  const candidate = all.models.planned.p80;
  const checks = {
    early: all.scored > 0 && contrast.deltaEarlyDays[1] < 0,
    pinball: all.scored > 0 && contrast.deltaPinball[1] <= -0.25,
    precision: contrast.pinballBootstrap95 !== null && contrast.pinballBootstrap95[1] < 0,
    issuance: all.people > 0 && 10 * (all.models.fixed.p80.finite - candidate.finite) <= all.people,
    delay: contrast.shared.meanDayDifference !== null && contrast.shared.meanDayDifference <= 1,
    distribution: all.scored > 0 && contrast.deltaRps[1] <= 0.01,
  };
  return {
    all, byDeclaration, unavailableDays, checks, relativeCriteriaMet: Object.values(checks).every(Boolean),
    calibrated: candidate.finitePeople >= 60 && candidate.wilson95 !== null &&
      candidate.wilson95[0] >= 0.75 && candidate.wilson95[1] <= 0.90,
    interpretation: all.scored === 0 ? 'noScoredParticipants'
      : candidate.finitePeople < 60 ? 'descriptiveBelowCalibrationSample' : 'evaluatePrespecifiedCriteria',
  };
}
