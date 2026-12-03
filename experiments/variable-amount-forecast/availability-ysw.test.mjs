import assert from 'node:assert/strict';
import test from 'node:test';
import { dailyEntries, monthPlans } from './availability-ysw.mjs';
import { ledgerSupport } from './availability-ledger.mjs';

test('uses stated daily minutes and explicit zero, preserving blank or cumulative-only days', () => {
  const data = dailyEntries(new Map([
    ['Feb.2024/1st.md', '# 2023/02/01(木)\n### Today:&nbsp; 2 hours 15 min\n- Total: 100 hours 0 min'],
    ['Feb.2024/2nd.md', '# 2024/02/02(金)\n- Today: 0 hours 0 min'],
    ['Feb.2024/3rd.md', '# 2024/02/03(土)\n- Today: hours min\n- Total: 102 hours 15 min'],
    ['Feb.2024/4th.md', '# 2024/02/04(日)\n- Total: 103 hours 12 min'],
    ['Feb.2024/5th.md', '# 2024/02/05(月)\n- Today: 2 hours 65 min'],
    ['Feb.2024/February Review.md', '# 2024/02/06(火)\n- Today: 0 hours 0 min'],
  ]));
  assert.deepEqual([...data], [['2024-02-01', 135], ['2024-02-02', 0]]);
});

test('rejects copies under another day, ranges and ambiguous years', () => {
  const entry = '# 2023/05/03(金)\n- Today: 1 hour 34 min';
  const data = dailyEntries(new Map([
    ['May2024/3rd.md', entry], ['May2024/4th.md', entry],
    ['May2024/5th.md', '# 2023/05/05(水)\n- Today: 0 hours 0 min'],
    ['May2024/6th.md', '# 2024/05/06(月)~05/07(火)\n- Today: 1 hour 0 min'],
    ['Non.2026/2nd.md', '# 2026/11/02(月)\n- Today: 1 hour 2 min'],
  ]));
  assert.deepEqual([...data], [['2024-05-03', 94], ['2026-11-02', 62]]);
});

test('calendar restrictions start after declaration and expire at that month end', () => {
  const february = monthPlans('2024-02', '2024-02-18', 'a').map(plan => plan.day);
  assert.deepEqual(february, ['2024-02-23', '2024-02-24', '2024-02-25']);
  const april = monthPlans('2024-04', '2024-03-31', 'b').map(plan => plan.day);
  assert.equal(april[0], '2024-04-06');
  assert.equal(april.at(-1), '2024-04-29');
  const may = monthPlans('2024-05', '2024-05-04', 'c').map(plan => plan.day);
  assert.deepEqual(may.slice(0, 3), ['2024-05-05', '2024-05-06', '2024-05-11']);
  assert.throws(() => monthPlans('2025-05', '2025-05-01', 'd'), /registered/);
});

test('ledger evidence narrows recorded crossings and retains the full origin if inconsistent', () => {
  const amounts = [null, null, 40, 60], totals = [null, 1000, null, 1100];
  assert.deepEqual(ledgerSupport(amounts, 1000, totals, 100), { arrivals: [4], compatible: true });
  assert.deepEqual(ledgerSupport(amounts, null, totals, 100), { arrivals: [1, 2, 3, 4], compatible: false });
  assert.deepEqual(ledgerSupport(amounts, 1000, [null, 1050, null, 1070], 100),
    { arrivals: [1, 2, 3, 4], compatible: false });
  assert.deepEqual(ledgerSupport([null, null], 800, [null, 840], 100),
    { arrivals: [3], compatible: true });
});

test('integer interval calculation matches enumerated short ledgers', () => {
  const target = 3, increments = [0, 1, 2, 3];
  for (const recorded of increments) {
    for (const middle of [null, 0, 2]) {
      const days = [null, middle, null];
      const available = new Set();
      for (const a of increments) for (const b of increments) for (const c of increments) {
        if ((middle !== null && b !== middle) || a + b !== recorded) continue;
        const crossing = [a, a + b, a + b + c].findIndex(total => total >= target);
        available.add(crossing < 0 ? 4 : crossing + 1);
      }
      const checked = ledgerSupport(days, 10, [null, 10 + recorded, null], target);
      assert.equal(checked.compatible, available.size > 0);
      if (available.size) assert.deepEqual(checked.arrivals, [...available].sort());
    }
  }
});
