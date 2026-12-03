// node experiments/variable-amount-forecast/availability-ysw.mjs /path/to/daily-reports
// Only numerical summaries leave the archive. The source's Total is cumulative.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { endOfDay, openDiaryArchive, replayDiary } from './availability-replay.mjs';
import { calendar, HORIZON } from './forecast.mjs';

const release = 'e8093b3501dfc6de3658f96f822b119ff3441c0b';
const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const reviews = [
  ['2024-02', '2024-02-18', 'fcc09745bce3cfe75deb4dad27a6bcbfdf982a88', 'Feb.2024/February Review.md'],
  ['2024-03', '2024-03-09', '2a37bd96ec7eece29158f9abf5570781515fd206', 'Mar.2024/March Review.md'],
  ['2024-04', '2024-03-31', '40f545ee308937c0ea00098516a0958b2dd759d0', "Apr.2024/April's Review.md"],
  ['2024-05', '2024-05-04', 'b028ad89ef655edd5daf6e25099af315cce1c57f', 'May2024/May Review.md'],
];
// NAOJ's 2024 calendar, published in 2023, including substitute holidays.
// https://eco.mtk.nao.ac.jp/koyomi/yoko/2024/rekiyou241.html
const holidays = new Set(['02-11', '02-12', '02-23', '03-20', '04-29', '05-03', '05-04', '05-05', '05-06']);

function entryDay(path, text) {
  const file = /^([A-Z][a-z]{2})\.?(20\d{2})\/(\d{1,2})(?:st|nd|rd|th)\.md$/.exec(path);
  if (!file) return null;
  // The November 2026 directory is spelled Non.2026. Cross-check it with the heading.
  const month = file[1] === 'Non' && file[2] === '2026' ? 11 : months.indexOf(file[1]) + 1;
  const day = Number(file[3]);
  const iso = [file[2], String(month).padStart(2, '0'), String(day).padStart(2, '0')].join('-');
  const date = new Date(iso + 'T00:00:00Z');
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== iso) return null;
  const title = text.split(/\r?\n/).find(line => /^(?:#\s+)?20\d\d\//.test(line));
  if (!title || /[~〜～→]/.test(title)) return null;
  const stamp = /^(?:#\s+)?(20\d{2})\/(\d{1,2})\/(\d{1,2})(?:\s*\(([日月火水木金土])\))?/.exec(title);
  if (!stamp || Number(stamp[2]) !== month || Number(stamp[3]) !== day) return null;
  // Some headings carry a stale year. Require agreement on month, day and weekday.
  if (stamp[1] !== file[2] && stamp[4] !== '日月火水木金土'[date.getUTCDay()]) return null;
  return iso;
}

export function dailyEntries(files, cumulative = false) {
  const days = new Map();
  for (const [path, content] of files) {
    const text = content.normalize('NFKC').replaceAll('&nbsp;', ' ');
    const day = entryDay(path, text);
    if (!day) continue;
    const rows = [...text.matchAll(/^\s*(?:[-*]|#{1,6})\s*(Today|Total):\s*(\d+)\s+hours?\s+(\d+)\s+min[ \t]*$/gim)]
      .filter(row => row[1].toLowerCase() === (cumulative ? 'total' : 'today'));
    if (rows.length !== 1) continue;
    const hours = Number(rows[0][2]), minutes = Number(rows[0][3]);
    const total = hours * 60 + minutes;
    if (minutes >= 60 || !Number.isSafeInteger(total) || (!cumulative && total > 1440)) continue;
    if (days.has(day) && days.get(day) !== total) throw new Error('Conflicting daily minutes on ' + day);
    days.set(day, total);
  }
  return days;
}

export function monthPlans(month, issued, sha) {
  if (!reviews.some(row => row[0] === month)) throw new Error('Month outside the registered plans');
  const first = calendar(month + '-01');
  const plans = [];
  for (let i = 0; first.date(i).startsWith(month); i++) {
    const day = first.date(i);
    if (day > issued && (first.weekend(i) || holidays.has(day.slice(5)))) plans.push({ issued, day, sha });
  }
  return plans;
}

export function replayYsw(repository) {
  const { readTree, commits, commitOn } = openDiaryArchive(repository, release, files => ({
    minutes: dailyEntries(files), totals: dailyEntries(files, true),
  }));
  const plans = reviews.flatMap(([month, issued, sha, file]) => {
    const revision = commits.find(commit => commit.sha === sha);
    if (!revision || revision.available <= endOfDay(calendar(issued).date(-1)) || revision.available > endOfDay(issued)) {
      throw new Error('Unexpected first-parent date for ' + month);
    }
    const review = execFileSync('git', ['-C', repository, 'show', sha + ':' + file], { encoding: 'utf8' });
    if (!/土曜日[^\n]*日曜日[^\n]*祝日[^\n]*\n[^\n]*勉強できない[^\n]*0時間/.test(review)) {
      throw new Error('Pinned revision lacks the registered plan for ' + month);
    }
    return monthPlans(month, issued, sha);
  });
  const final = readTree(release);
  function ledgerAt(day) {
    const start = readTree(commitOn(day).sha).totals.get(day);
    const dates = calendar(day);
    const future = Array.from({ length: HORIZON }, (_, i) => {
      const date = dates.date(i + 1);
      // Only the February–May ledger series was audited for stable scope.
      return date <= '2024-05-31' ? final.totals.get(date) : null;
    });
    return { start: start === final.totals.get(day) ? start : null, future };
  }
  // The December 1 archive ends at the November 19 report. Later silence is follow-up loss.
  const results = replayDiary({ firstDay: '2023-03-22', closedDay: '2026-11-20', recurring: true,
    historyAt: day => readTree(commitOn(day).sha).minutes, actual: final.minutes, plans, ledgerAt });
  return { release, ...results };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3) throw new Error('Pass a local clone of YSWEngineer/daily-reports');
  console.log(JSON.stringify(replayYsw(process.argv[2]), null, 2));
}
