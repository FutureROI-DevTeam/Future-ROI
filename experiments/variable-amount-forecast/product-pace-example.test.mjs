import assert from 'node:assert/strict';
import test from 'node:test';
import { predictWithQuestionPrior } from '../../packages/prediction/dist/src/index.js';

// 11/1から4週間、各週の1・2・4・7日目に学習した合成例。残りは180分。
const studyDays = [true, true, false, true, false, false, true];
const goal = { initialProgress: 0, totalRequired: 660, sessionAmount: 30 };
const mapping = {
  version: 'r11-strength4-v1',
  values: { LOW: { alpha: 1, beta: 3 }, MID: { alpha: 2, beta: 2 }, HIGH: { alpha: 3, beta: 1 } },
};

function makeLogs(firstFortnight, lastFortnight) {
  return Array.from({ length: 28 }, (_, i) => {
    const studied = studyDays[i % 7];
    const minutes = i < 14 ? firstFortnight : lastFortnight;
    return {
      localDate: `2026-11-${String(i + 1).padStart(2, '0')}`,
      status: studied ? 'DONE' : 'SKIPPED',
      amount: studied ? minutes : null,
    };
  });
}

function runForecast(logs, recoveryAnswer = null) {
  return predictWithQuestionPrior({
    prediction: { goal, logs, today: '2026-11-28' },
    answers: { a: null, b: recoveryAnswer },
    mapping,
  }).prediction;
}

// 直近の1週間を丸ごと繰り返すと仮定した場合の到達日。
function arrivalIfWeekRepeats(week, remaining) {
  const weekTotal = week.reduce((sum, log) => sum + (log.amount ?? 0), 0);
  assert.ok(weekTotal > 0 && remaining > 0);
  const fullWeeksBeforeArrival = Math.floor((remaining - 1) / weekTotal);
  let accumulated = fullWeeksBeforeArrival * weekTotal;
  for (const [index, log] of week.entries()) {
    accumulated += log.amount ?? 0;
    if (accumulated >= remaining) return fullWeeksBeforeArrival * 7 + index + 1;
  }
  assert.fail('The remaining minutes should fit within the last week');
}

test('R-11 gives the same dates for rising, falling and steady study minutes at equal progress', () => {
  const cases = [
    { first: 5, last: 55, recentMinutes: 440, arrival: 7 },
    { first: 55, last: 5, recentMinutes: 40, arrival: 63 },
    { first: 30, last: 30, recentMinutes: 240, arrival: 9 },
  ];
  for (const { first, last, recentMinutes, arrival } of cases) {
    const logs = makeLogs(first, last);
    const result = runForecast(logs);
    assert.equal(result.progress.done, 480);
    assert.equal(logs.slice(-14).reduce((sum, log) => sum + (log.amount ?? 0), 0), recentMinutes);
    assert.equal(result.completion.p50Days, 11);
    assert.equal(result.completion.p80Days, 13);
    assert.equal(arrivalIfWeekRepeats(logs.slice(-7), goal.totalRequired - result.progress.done), arrival);
  }
});

test('omitting rest days changes R-11 evidence and the effect of a recovery answer', () => {
  const logs = makeLogs(30, 30);
  const onlyStudy = logs.filter(log => log.status === 'DONE');
  const explicitRest = runForecast(logs);
  const unknownRest = runForecast(onlyStudy);
  const answered = runForecast(onlyStudy, 'MID');
  assert.equal(explicitRest.observations.effectiveTransitions, 27);
  assert.equal(explicitRest.completion.p80Days, 13);
  assert.equal(unknownRest.observations.effectiveTransitions, 7);
  assert.deepEqual(unknownRest.completion, { status: 'insufficient', reason: 'NO_SKIP_ORIGIN_TRANSITION' });
  assert.equal(answered.completion.p80Days, 10);
});
