// Replay a pinned, manually audited public diary. No diary prose is exported.
import { pathToFileURL } from 'node:url';
import { calendar } from './forecast.mjs';
import { endOfDay, openDiaryArchive, replayDiary } from './availability-replay.mjs';

const release = 'bd616cd1be0457be5c7a4d21e1d7eb7d4613225d';
// Each is an all-study rest intention in the cited revision. A programming-only
// break cannot remove a day from a target that includes English study.
const declarations = [
  ['cb3ab787881f36e996e537b45d2d0f114bbb71bd', '2024-12-09', '2024-12-10'],
  ['2d545910deeea5daac95a0cc7d4b163af732b46f', '2025-05-05', '2025-05-06'],
  ['a61f2a651c39c47b0ed22a1a5014c80f987f168d', '2025-05-08', '2025-05-10'],
  ['6e62811af8b3f9fc021b3fc625a386b9cd354301', '2025-07-24', '2025-07-25'],
];

export function diaryDay(path) {
  // Both irregular paths are dated by the author's original commit summaries.
  if (path === '2024/14.md') return '2024-10-14';
  if (path === '202416.md') return '2024-10-16';
  const match = /^(\d{4})\/(\d{1,2})\/(\d{1,2})\.md$/.exec(path)
    ?? /^(\d{4})\/(\d{2})(\d{2})\.md$/.exec(path);
  if (!match) return null;
  const date = [match[1], match[2].padStart(2, '0'), match[3].padStart(2, '0')].join('-');
  calendar(date);
  return date;
}

export function diaryMinutes(text) {
  const lines = text.normalize('NFKC').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const header = lines.findIndex(line => /^(?:#+\s*)?学習時間\s*$/.test(line));
  if (header < 0) return null;
  const amount = /^[•・*-]?\s*(\d+(?:\.\d+)?)\s*h(?:\s*\(([^()]+)\))?$/i.exec(lines[header + 1] ?? '');
  if (!amount) return null;
  const total = Number(amount[1]) * 60;
  if (!Number.isSafeInteger(total)) return null;
  if (amount[2]) {
    const parts = /^プログラミング:\s*(\d+(?:\.\d+)?)\s*h\s+英語学習:\s*(\d+(?:\.\d+)?)\s*h$/i.exec(amount[2]);
    if (!parts || Math.abs((Number(parts[1]) + Number(parts[2])) * 60 - total) > 1e-8) return null;
  }
  return total;
}

export function studyDays(files) {
  const days = new Map();
  for (const [path, text] of files) {
    const day = diaryDay(path);
    if (!day) continue;
    const value = diaryMinutes(text);
    if (value === null) continue;
    if (days.has(day) && days.get(day) !== value) throw new Error('Conflicting amounts for ' + day);
    days.set(day, value);
  }
  // This later entry explicitly reports the previous day's rest. It can only
  // contribute to snapshots in which that version of the entry exists.
  if (!days.has('2025-04-17') && files.get('2025/04/18.md')?.includes('昨日、勉強を休んだ')) {
    days.set('2025-04-17', 0);
  }
  return days;
}

export function replay(repository) {
  const { commits, readTree, commitOn } = openDiaryArchive(repository, release, studyDays);
  const plans = declarations.map(([sha, issued, day]) => {
    const commit = commits.find(item => item.sha === sha);
    if (!commit || commit.available <= endOfDay(calendar(issued).date(-1)) ||
        commit.available > endOfDay(issued) || day <= issued) throw new Error('Invalid declaration provenance');
    return { issued, day, sha };
  });
  const historyAt = day => readTree(commitOn(day).sha);
  return { release, ...replayDiary({ firstDay: '2024-10-11', closedDay: '2026-12-01',
    historyAt, actual: readTree(release), plans }) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3) throw new Error('Pass the local clone of the source diary');
  console.log(JSON.stringify(replay(process.argv[2]), null, 2));
}
