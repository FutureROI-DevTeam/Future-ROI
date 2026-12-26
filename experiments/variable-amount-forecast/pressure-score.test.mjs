import assert from 'node:assert/strict';
import test from 'node:test';
import { summarizePressure } from './pressure-score.mjs';
import { summarizeSlowdown } from './slowdown-score.mjs';

const cdf = day => Array.from({ length: 14 }, (_, i) => Number(i + 1 >= day));
const equal = { global: .5, state: .5, calendarOnly: .5, calendar: .5 };
const count = (occurrences, people) => ({ occurrences, people });

function row(person, origin, a, b, arrivals, informative, weights = equal) {
  const all = cdf(a), recent = cdf(b);
  const curves = { all, recent, switched: recent };
  for (const [name, w] of Object.entries({ fixed: .5, ...weights })) {
    curves[name] = all.map((p, i) => (1 - w) * p + w * recent[i]);
  }
  return { person, origin, arrivals, informative, weights, curves };
}

test('summarizes actual history support, paired loss and individual weighting on identical origins', () => {
  const rows = [
    row('A', 84, 2, 9, [1, 10, 15], 1, { global: .05, state: .4, calendarOnly: .09, calendar: .6 }),
    row('A', 98, 2, 9, [10], 2),
    row('B', 84, 15, 3, [15], 0),
    { person: 'C', origin: 84, curves: null, weights: null, informative: 0, arrivals: [15] },
  ];
  const result = summarizePressure(rows);
  const legacy = summarizeSlowdown(rows);
  assert.deepEqual(result.models.all, legacy.models.all);
  assert.deepEqual(result.contrasts['recent-all'], legacy.contrasts['recent-all']);
  assert.deepEqual([result.people, result.occurrences, result.scoredPeople, result.scored, result.unknownOrigin],
    [3, 4, 2, 3, 1]);
  assert.equal(result.models.all.p80.finiteRate, .5);
  assert.equal(result.models.all.p80.wilson95, null);
  const s = result.support;
  assert.deepEqual(s.informativeHistory, count(2, 1));
  assert.deepEqual(s.noInformativeHistory, count(1, 1));
  assert.deepEqual(s.priorCountByOrigin, { 0: 1, 1: 1, 2: 1 });
  assert.deepEqual(s.changes['state-global'].deadline, count(1, 1));
  assert.deepEqual(s.changes['calendar-state'].weight, count(1, 1));
  assert.deepEqual(s.changes['calendar-state'].deadline, count(0, 0));
  assert.deepEqual(s.bothEndpointsTooEarly, { definite: count(1, 1), possible: count(2, 1) });
  assert.deepEqual(s.bothEndpointsTooLate, { definite: count(0, 0), possible: count(1, 1) });
  assert.deepEqual(s.oracleIntervalVsAll.deltaPinball, [-2.8, -1.4]);
  assert.deepEqual(s.sameEndpointDay, count(0, 0));
  for (const outside of Object.values(s.outsideEndpointRange)) assert.deepEqual(outside, count(0, 0));
});

test('distinguishes issuing a finite day from losing it, and handles identical tail endpoints', () => {
  const weights = { global: .5, state: .9, calendarOnly: .5, calendar: .7 };
  const result = summarizePressure([
    row('A', 84, 15, 3, [8], 3, weights),
    row('B', 84, 15, 15, [14], 0),
  ]);
  assert.deepEqual(result.support.changes['state-global'].gainedFinite, count(1, 1));
  assert.deepEqual(result.support.changes['calendar-state'].lostFinite, count(1, 1));
  assert.deepEqual(result.support.sameEndpointDay, count(1, 1));
  assert.deepEqual(result.support.bothEndpointsTooLate.definite, count(1, 1));
  assert.deepEqual(result.support.bothEndpointsTooEarly.possible, count(0, 0));
  assert.equal(result.contrasts['state-global'].shared.people, 0);
  assert.equal(result.models.state.p80.finitePeople, 1);
  assert.deepEqual(result.models.state.p80.hits, [0, 0]);
  assert.deepEqual(result.support.oracleIntervalVsAll.deltaPinball, [-.7, -.7]);
});

test('empty cohorts cannot establish evidence; invalid weight metadata is rejected', () => {
  const result = summarizePressure([]);
  assert.deepEqual(result.support.oracleIntervalVsAll.deltaPinball, [null, null]);
  assert.equal(result.models.calendar.p80.finiteRate, null);
  assert.equal(result.contrasts['state-fixed'].pinballBootstrap95, null);
  const orphan = row('A', 84, 1, 1, [1], 0);
  assert.throws(() => summarizePressure([{ ...orphan, weights: null }]), /recent-history weight/);
  assert.throws(() => summarizePressure([{ ...orphan, informative: -1 }]), /informative past/);
});
