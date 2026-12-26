import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { calendars } from './study5-p80.mjs';

test('Study 5 reads reported actual minutes, separates corroborated rest and excludes day 36', () => {
  const dir = mkdtempSync(join(tmpdir(), 'future-roi-diary5-'));
  const r = process.env.RSCRIPT || 'Rscript';
  try {
    const file = join(dir, 'fixture.RData');
    const create = [
      'data <- data.frame(id=rep(11,36),day=35:0,studyday=1,time_use=30,goal_achiev=3,procrastination=2)',
      'd <- function(i) which(data$day==i-1)',
      'data$studyday[d(1)] <- 0',
      'data$time_use[d(1)] <- 0',
      'data$studyday[d(2)] <- 0',
      'data$time_use[d(2)] <- 0',
      'data[d(2),c("goal_achiev","procrastination")] <- NA_real_',
      'data$time_use[d(3)] <- NA_real_',
      'data$time_use[d(4)] <- 0',
      'data$studyday[d(5)] <- 0',
      'data$time_use[d(6)] <- 900',
      'data$time_use[d(35)] <- 899',
      'data$time_use[d(36)] <- 777',
      'save(data,file=commandArgs(TRUE)[1])',
    ].join(';');
    execFileSync(r, ['--vanilla', '-e', create, file], { stdio: 'pipe' });
    const adapter = fileURLToPath(new URL('./study5-days.R', import.meta.url));
    const csv = execFileSync(r, ['--vanilla', adapter, file], { encoding: 'utf8' });
    const [primary, sensitivity] = calendars(csv);
    assert.equal(primary[0].days.length, 35);
    assert.equal(primary[0].days.at(-1), 899);
    assert.deepEqual(primary[0].days.slice(0, 7), [0, null, null, null, null, null, 30]);
    assert.deepEqual(sensitivity[0].days.slice(0, 7), [0, 0, null, null, null, null, 30]);
    assert.throws(() => calendars(csv.trimEnd() + '\n11,35,899,899'), /Duplicate/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
