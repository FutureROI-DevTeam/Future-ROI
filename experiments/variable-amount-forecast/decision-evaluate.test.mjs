import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateDiaries } from './decision-evaluate.mjs';
import { externalDecision } from './decision-gate.mjs';

test('future outcomes change scores but cannot choose the cohort, forecast or fixed-amount quantiles', () => {
  const history = Array.from({ length: 28 }, (_, i) => i % 4 < 2 ? 85 : 0);
  const run = future => evaluateDiaries(new Map([['one', [...history, ...future]]]), [28], 28);
  const positive = run(Array(14).fill(180)), blank = run(Array(14).fill(null));
  for (const task of ['plan', 'actual']) {
    const a = positive.tasks[task], b = blank.tasks[task];
    assert.equal(a.common.people, 1);
    assert.deepEqual(a.weekCounts, [0, 0, 0, 0, 1]);
    assert.deepEqual(a.weekCounts, b.weekCounts);
    assert.deepEqual(a.completedBy14, { yes: 1, no: 0, unknown: 0 });
    assert.deepEqual(b.completedBy14, { yes: 0, no: 0, unknown: 1 });
    for (const key of Object.keys(a.common.models)) {
      assert.equal(a.common.models[key].p80.meanCdfAt, b.common.models[key].p80.meanCdfAt);
    }
  }
  assert.throws(() => evaluateDiaries(new Map([['one', history]]), [28], 28), /calendar/);
});

test('a missing external study or a breached development guard cannot pass the gate', () => {
  const group = { people: 30, contrasts: { 'paired-iid': { deltaRps: [0, 0.021] } } };
  const cohort = { tasks: { actual: { common: group, high: group } } };
  const dev = { liborius: cohort, uncertainZeros: cohort, theobald: cohort };
  const unavailable = externalDecision(null, dev, 1);
  assert.equal(unavailable.recommendation, 'HELD');
  assert.equal(unavailable.checks.subgroupRps, false);
  assert.throws(() => externalDecision({ ...cohort, origins: [16], historyDays: 16 }, dev, 1), /Study 3/);
  const good = { ...group, people: 200, occurrences: 200, models: {
    paired: { p80: { finitePeople: 180, finiteRate: 0.9, wilson95: [0.76, 0.87] } },
    iid: { p80: { finiteRate: 0.92 } },
  }, contrasts: { 'paired-iid': { deltaRps: [-0.03, -0.02], bootstrap95: [-0.04, -0.015] },
    'paired-repeat': { bootstrap95: [-0.04, -0.012] } } };
  const external = { origins: [21], historyDays: 21, source: 'theobald-2023-study3',
    protocol: 'decision-week-path-v1', inputSha256: 'ee7ca851d5ca0ded0ae11ae78b29ad83aa9f83885502b54eeb489213d750e816',
    tasks: { actual: { common: good, high: good } } };
  assert.equal(externalDecision(external, dev, 1).recommendation, 'HELD');
  const consistent = { liborius: external, uncertainZeros: external, theobald: external };
  assert.equal(externalDecision(external, consistent, 1).recommendation, 'PROSPECTIVE_PILOT_ONLY');
  assert.throws(() => externalDecision({ ...external, inputSha256: 'a'.repeat(64) }, consistent, 1), /Study 3/);
  assert.equal(externalDecision(external, consistent, 100).recommendation, 'HELD');
});
