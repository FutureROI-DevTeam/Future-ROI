import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { evaluatePeople } from './external-p80.mjs';

const digest = '3123858c8b65a33aa7f88413e8b2fb2882450b98a0bf0714493bb9ea5def2a25';

export function calendars(csv) {
  const [header, ...lines] = csv.trimEnd().split(/\r?\n/);
  if (header !== 'id,day,minutes,reportedZeroMinutes') throw new Error('Unexpected columns');
  const byPerson = new Map();
  for (const line of lines) {
    const fields = line.split(',');
    const [id, dayField, ...amounts] = fields;
    const day = Number(dayField);
    if (fields.length !== 4 || !/^\d+$/.test(id) || !Number.isInteger(day) || day < 1 || day > 36 ||
        !amounts.every(x => x === '' || /^\d+$/.test(x) && Number(x) < 900)) {
      throw new Error('Invalid Study 5 row');
    }
    if (!byPerson.has(id)) byPerson.set(id, new Map());
    const entries = byPerson.get(id);
    if (entries.has(day)) throw new Error('Duplicate study day');
    entries.set(day, amounts.map(x => x === '' ? null : Number(x)));
  }
  const output = [[], []];
  for (const entries of byPerson.values()) {
    if (entries.size !== 36) throw new Error('Incomplete study calendar');
    for (let policy = 0; policy < 2; policy++) {
      output[policy].push({ days: Array.from({ length: 35 }, (_, i) => entries.get(i + 1)[policy]) });
    }
  }
  return output;
}

export function readStudy5(input) {
  if (createHash('sha256').update(readFileSync(input)).digest('hex') !== digest) {
    throw new Error('Unexpected Study 5 release');
  }
  const adapter = fileURLToPath(new URL('./study5-days.R', import.meta.url));
  const data = execFileSync(process.env.RSCRIPT || 'Rscript', ['--vanilla', adapter, input], { encoding: 'utf8' });
  const [primary, sensitivity] = calendars(data);
  if (primary.length !== 127) throw new Error('Unexpected Study 5 population');
  return [primary, sensitivity];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [primary, sensitivity] = readStudy5(process.argv[2]);
  console.log(JSON.stringify({ protocol: 'external-m1-p80-v2', source: 'theobald-study5', sha256: digest,
    primary: evaluatePeople(primary, 21), reportedZeros: evaluatePeople(sensitivity, 21) }));
}
