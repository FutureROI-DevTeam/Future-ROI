import { HORIZON } from './forecast.mjs';

const DAY_MS = 86_400_000;

// Both Registrar calendars were archived on 2022-12-11, before the three terms.
// These are common 16-week dates. Only the Friday of E-Days is marked no-class.
// The final interval joins the last regular class to the last scheduled final exam.
const terms = [
  { start: '2023-01-10', lastExam: '2023-05-10', special: [
    ['2023-01-16', '2023-01-16'], ['2023-02-20', '2023-02-21'],
    ['2023-03-18', '2023-03-26'], ['2023-04-14', '2023-04-14'],
    ['2023-05-03', '2023-05-10'],
  ] },
  { start: '2023-08-21', lastExam: '2023-12-13', special: [
    ['2023-09-04', '2023-09-04'], ['2023-10-16', '2023-10-17'],
    ['2023-11-22', '2023-11-24'], ['2023-12-06', '2023-12-13'],
  ] },
  { start: '2024-01-09', lastExam: '2024-05-08', special: [
    ['2024-01-15', '2024-01-15'], ['2024-02-19', '2024-02-20'],
    ['2024-03-16', '2024-03-24'], ['2024-04-12', '2024-04-12'],
    ['2024-05-01', '2024-05-08'],
  ] },
];

function classify(specialDays) {
  if (specialDays === 0) return 'ordinary';
  return specialDays === HORIZON ? 'special' : 'mixed';
}

// origin is the number of elapsed days. Raw day 84 is the 85th diary day.
// The second phase is a study-design scenario and carries no individual exam date.
export function liboriusCalendar(origin) {
  if (!Number.isSafeInteger(origin) || origin < 0 || origin + HORIZON > 154) return null;
  return classify(Math.min(HORIZON, Math.max(0, origin + HORIZON - 84)));
}

function isoDate(day) {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

export function minesCalendar(origin, periods, startDate) {
  if (!Number.isSafeInteger(origin) || origin < 0 || !Array.isArray(periods) ||
      !periods.some(([start, end]) => start <= origin && origin + HORIZON <= end)) return null;
  if (typeof startDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return null;
  const firstDay = Date.parse(startDate) / DAY_MS;
  if (!Number.isFinite(firstDay) || isoDate(firstDay) !== startDate) return null;
  const first = firstDay + origin;
  const last = first + HORIZON - 1;
  // The dates and the complete follow-up must belong to a single documented term.
  const term = terms.find(t => Date.parse(t.start) / DAY_MS <= first && last <= Date.parse(t.lastExam) / DAY_MS);
  if (!term) return null;

  let specialDays = 0;
  for (let day = first; day <= last; day++) {
    const date = isoDate(day);
    if (term.special.some(([start, end]) => start <= date && date <= end)) specialDays++;
  }
  return classify(specialDays);
}
