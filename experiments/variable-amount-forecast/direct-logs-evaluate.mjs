import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { directHistory, fitDirect } from './direct-arrival.mjs';
import { donorExamples } from './direct-diaries.mjs';
import { deadlineDifferences, meanBounds } from './direct-score.mjs';
import { arrivalSupport } from './decision-score.mjs';
import { quantileDay } from './evaluate.mjs';
import { HORIZON, checkAmounts } from './forecast.mjs';
import { personalForecast } from './personal.mjs';
import { variability } from './personal-weeks.mjs';
import { readRelease } from './study-p80.mjs';

export function logOrigins(days) {
  checkAmounts(days, 'timer diary');
  const origins = [];
  for (let origin = 21; origin + HORIZON <= days.length; origin++) {
    const history = days.slice(origin - 21, origin);
    if (history.at(-1) === null || variability(history) !== 'high') continue;
    origins.push(origin);
    origin += HORIZON - 1;
  }
  return origins;
}

export function evaluateLog(days, predict) {
  const rows = logOrigins(days).map(origin => {
    const history = days.slice(origin - 21, origin);
    const arrivals = arrivalSupport(days.slice(origin, origin + HORIZON), 600);
    const direct = quantileDay(predict(directHistory(history).x).direct, 0.8);
    const iid = quantileDay(personalForecast(history, 600).curves.iidEmpirical, 0.8);
    return { origin, direct, iid, arrivals };
  });
  const issued = {};
  for (const name of ['direct', 'iid']) {
    const finite = rows.filter(row => row[name] !== null);
    issued[name] = { finite: finite.length,
      hits: [finite.filter(r => r.arrivals.at(-1) <= r[name]).length, finite.filter(r => r.arrivals[0] <= r[name]).length] };
  }
  const paired = rows.map(row => deadlineDifferences(row.arrivals, row.direct, row.iid));
  const common = rows.filter(row => row.direct !== null && row.iid !== null);
  return {
    calendarDays: days.length, unknownDays: days.filter(v => v === null).length, knownZeros: days.filter(v => v === 0).length,
    people: 1, origins: rows.length, first: rows[0] ?? null, issued,
    common: { origins: common.length, earlier: common.filter(r => r.direct < r.iid).length,
      equal: common.filter(r => r.direct === r.iid).length, later: common.filter(r => r.direct > r.iid).length },
    deltaEarlyDays: meanBounds(paired.map(d => d.early)), deltaLateDays: meanBounds(paired.map(d => d.late)),
    deltaPinball: meanBounds(paired.map(d => d.pinball)),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4) throw new Error('Expected Liborius RData and verified timer calendar JSON');
  const donors = donorExamples(readRelease('liborius', process.argv[2], 'unknownMorningOnly').diaries);
  const log = JSON.parse(readFileSync(process.argv[3], 'utf8').replace(/^\uFEFF/, ''));
  console.log(JSON.stringify({ protocol: 'direct-arrival-single-person-v1', source: log.source, audit: log.audit,
    ...evaluateLog(log.days, fitDirect(donors)) }, null, 2));
}
