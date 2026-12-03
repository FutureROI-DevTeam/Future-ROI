// Prepare a two-person invented cohort for an end-to-end run on machinery without private data.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [directory] = process.argv.slice(2);
if (!directory) throw new Error('Expected a new example directory');
mkdirSync(directory);
const write = (name, value) => writeFileSync(join(directory, name), JSON.stringify(value, null, 2), { flag: 'wx' });
const ids = ['example-followed', 'example-changed'];
const asOf = '2025-03-25T20:00:00.000Z';
write('roster.json', { mode: 'archived', evidence: 'Synthetic fixture for software verification only',
  closedAt: '2025-04-09T00:00:00.000Z', lastOrigin: 84,
  people: ids.map(person => ({ person, firstHistoryDay: '2025-01-01', timeZone: 'UTC' })) });
for (const person of ids) {
  const history = Array.from({ length: 84 }, (_, i) => (i < 70 ? [60, 240] : [30, 120])[i % 2]);
  const plans = ['2025-03-26', '2025-03-27', '2025-03-28'].map(day => ({
    day, status: 'unavailable', recordedAt: '2025-03-24T12:00:00.000Z',
  }));
  write(person + '.json', { person, asOf, history, plans });
}
write('followups.json', ids.map((person, index) => ({ person, asOf,
  days: Array.from({ length: 14 }, (_, day) => index === 0 && day < 3 ? 0 : 75) })));
