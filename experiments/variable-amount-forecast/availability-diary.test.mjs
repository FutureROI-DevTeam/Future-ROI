import assert from 'node:assert/strict';
import test from 'node:test';
import { diaryDay, diaryMinutes, studyDays } from './availability-diary.mjs';
import { replayDiary } from './availability-replay.mjs';
import { calendar } from './forecast.mjs';

test('dated aliases, an unmarked heading and matching subtotals give one daily total', () => {
  const report = '学習時間\n　 • 3.0h (プログラミング:2.0h　英語学習:1.0 h)';
  assert.equal(diaryDay('2025/02/4.md'), '2025-02-04');
  assert.equal(diaryDay('28.md'), null);
  assert.deepEqual([...studyDays(new Map([['2024/14.md', report], ['2024/1014.md', report]]))],
    [['2024-10-14', 180]]);
  assert.equal(diaryMinutes('## 学習時間\n- 0.15h'), 9);
  assert.equal(diaryMinutes('## 学習時間\n- 1h (プログラミング:1h 英語学習:1h)'), null);
  assert.equal(diaryMinutes('## 学習時間\n- 3.5h (プログラミング:2h 起業:1.5h)'), null);
  assert.equal(diaryMinutes('## 学習時間\n明日は勉強を休む'), null);
});

test('a retrospective rest is only available in a tree containing the retrospective entry', () => {
  assert.equal(studyDays(new Map()).has('2025-04-17'), false);
  assert.equal(studyDays(new Map([['2025/04/18.md', '昨日、勉強を休んだ']])).get('2025-04-17'), 0);
});

test('the amount model and the observed arrival both target 600 minutes', () => {
  const dates = calendar('2025-01-01');
  const diary = new Map(Array.from({ length: 110 }, (_, i) => [dates.date(i), 120]));
  const plans = [{ issued: dates.date(83), day: dates.date(84) }];
  const report = replayDiary({ firstDay: dates.date(0), closedDay: dates.date(110),
    historyAt: () => diary, actual: diary, plans }).declarations[0];
  assert.deepEqual(report.arrivals, [5]);
  assert.equal(report.fixed, 5);
  assert.equal(report.planned, 6);
});

test('recurring eligibility requires a known issue day and uses only plans available then', () => {
  const dates = calendar('2025-01-01');
  const actual = new Map(Array.from({ length: 110 }, (_, i) => [dates.date(i), i % 2 ? 120 : 30]));
  const historyAt = () => {
    const values = new Map(actual);
    values.delete(dates.date(83));
    return values;
  };
  const plans = [{ issued: dates.date(83), day: dates.date(85) }, { issued: dates.date(89), day: dates.date(90) }];
  const options = { firstDay: dates.date(0), closedDay: dates.date(110), actual, historyAt, plans };
  const monthly = replayDiary({ ...options, recurring: true });
  assert.equal(monthly.firstHighWithPlan.origin, 85);
  assert.equal(monthly.firstHighWithPlan.planned, monthly.firstHighWithPlan.fixed + 1);
  const timing = monthly.byTiming;
  assert.equal(timing.all.origins, timing.byFixedP80.origins + timing.afterFixedP80.origins + timing.noFiniteFixedP80.origins);
  assert.ok(timing.byFixedP80.origins >= 1);
  assert.equal(replayDiary(options).firstHighWithPlan.origin, 90);
  assert.equal(monthly.declarations[0].issued, false);
});
