import { createHash, randomUUID } from 'node:crypto';
import { linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { canonicalInstant, freezeAvailability, localDay, validOrigin } from './availability.mjs';
import { scoreAvailability } from './availability-score.mjs';
import { calendar, HORIZON } from './forecast.mjs';

const readJson = file => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const encoded = data => JSON.stringify(data, null, 2) + '\n';
const digest = text => createHash('sha256').update(text).digest('hex');

// Publish a complete file without overwriting a previous freeze or leaving a partial snapshot.
function saveOnce(path, data) {
  const temporary = path + '.' + randomUUID() + '.tmp';
  writeFileSync(temporary, encoded(data), { flag: 'wx', mode: 0o600 });
  try { linkSync(temporary, path); }
  finally { unlinkSync(temporary); }
}

function validateRoster(roster, now) {
  if (!['prospective', 'archived'].includes(roster.mode) || !Array.isArray(roster.people) ||
      !roster.people.length || !validOrigin(roster.lastOrigin) || !roster.evidence?.trim()) {
    throw new Error('Expected a fixed cohort, source provenance, mode and last scheduled origin');
  }
  canonicalInstant(roster.closedAt);
  const ids = new Set();
  for (const { person, timeZone, firstHistoryDay } of roster.people) {
    if (typeof person !== 'string' || !person.trim() || ids.has(person)) throw new Error('Duplicate or invalid ID');
    ids.add(person);
    const days = calendar(firstHistoryDay);
    if (days.date(roster.lastOrigin - 1 + HORIZON) >= localDay(roster.closedAt, timeZone)) {
      throw new Error('Planned close precedes the end of follow-up');
    }
    if (roster.mode === 'prospective' && localDay(now, timeZone) > days.date(83)) {
      throw new Error('Register the cohort before the first forecast window');
    }
  }
}

function snapshotPath(dir, person, origin) {
  return join(dir, digest(person) + '-' + origin + '.json');
}

export function runAvailability(action, dir, input, now = new Date().toISOString()) {
  const rosterPath = join(dir, 'cohort.json');
  if (action === 'init') {
    validateRoster(input, now);
    mkdirSync(dir, { recursive: true });
    saveOnce(rosterPath, input);
    return { participants: input.people.length, mode: input.mode, cohortSha256: digest(encoded(input)) };
  }
  const roster = readJson(rosterPath);
  if (action === 'freeze') {
    const member = roster.people.find(p => p.person === input.person);
    if (!member || !Array.isArray(input.history) || input.history.length > roster.lastOrigin) {
      throw new Error('Participant or origin outside registered cohort');
    }
    if (roster.mode === 'prospective' && Object.hasOwn(input, 'asOf')) {
      throw new Error('The prospective freeze uses the system clock');
    }
    const asOf = roster.mode === 'prospective' ? now : canonicalInstant(input.asOf);
    if (asOf > now || calendar(member.firstHistoryDay).date(input.history.length - 1) !== localDay(asOf, member.timeZone)) {
      throw new Error('As-of time and calendar day of history do not match');
    }
    const snap = freezeAvailability({ ...input, asOf, timeZone: member.timeZone });
    saveOnce(snapshotPath(dir, member.person, snap.origin), snap);
    return { asOf: snap.asOf, origin: snap.origin, eligible: snap.eligible, snapshotSha256: digest(encoded(snap)) };
  }
  if (action !== 'score') throw new Error('Expected init, freeze or score');
  if (canonicalInstant(now) < roster.closedAt) throw new Error('Registered study period has not ended');
  const selected = [];
  for (const member of roster.people) {
    for (let origin = 84; origin <= roster.lastOrigin; origin += HORIZON) {
      // Missing earlier snapshots abort the comparison rather than silently selecting a later success.
      const snap = readJson(snapshotPath(dir, member.person, origin));
      if (snap.origin !== origin || snap.person !== member.person || snap.timeZone !== member.timeZone ||
          localDay(snap.asOf, snap.timeZone) !== calendar(member.firstHistoryDay).date(origin - 1)) {
        throw new Error('Snapshot does not match the registered origin');
      }
      if (snap.eligible) {
        selected.push(snap);
        break;
      }
    }
  }
  const report = { cohortSha256: digest(encoded(roster)), enrolled: roster.people.length,
    eligible: selected.length, ...scoreAvailability(selected, input, roster.closedAt) };
  saveOnce(join(dir, 'result.json'), report);
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [action, dir, file, ...extra] = process.argv.slice(2);
  if (!dir || !file || extra.length) throw new Error('Usage: availability-run.mjs init|freeze|score private-directory input.json');
  console.log(encoded(runAvailability(action, dir, readJson(file))).trimEnd());
}
