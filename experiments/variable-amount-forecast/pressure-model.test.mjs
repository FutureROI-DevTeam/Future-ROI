import assert from 'node:assert/strict';
import test from 'node:test';
import { paceState, pressureForecast, typicalBand } from './pressure-model.mjs';

const block = day => Array.from({ length: 14 }, (_, i) => i + 1 === day ? 600 : 0);
const uncertain = (first, last) => block(last).map((value, i) => i + 1 === first ? null : value);
const curves = { all: Array(14).fill(0.1), recent: Array(14).fill(0.9), switched: Array(14).fill(0.9) };
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-12);

test('the usual range uses complete, end-aligned older blocks and the mean of even middle values', () => {
  assert.equal(typicalBand(Array(41).fill(0)), null);
  assert.equal(paceState([]), 'short');
  const old = [...uncertain(2, 5), ...uncertain(3, 10)];
  const history = [...old, ...block(14), ...block(8)];
  assert.deepEqual(typicalBand(history), [2.5, 7.5]);
  assert.deepEqual(typicalBand([600, 600, 600, ...history]), [2.5, 7.5]);
  assert.deepEqual(typicalBand([...old, ...block(1), ...block(1)]), [2.5, 7.5]);
});

test('single, persistent, usual and uncertain use both sides and strict slowdown, including the 15-day tail', () => {
  const classify = (old, previous, recent) => paceState([...old, ...previous, ...recent]);
  assert.equal(classify(block(4), block(4), block(6)), 'single');
  assert.equal(classify(block(4), uncertain(3, 9), block(6)), 'single');
  assert.equal(classify(block(4), block(5), block(6)), 'persistent');
  assert.equal(classify(block(4), block(13), block(4)), 'usual');
  assert.equal(classify(uncertain(2, 9), block(11), block(5)), 'uncertain');
  assert.equal(classify(block(7), block(9), Array(14).fill(null)), 'uncertain');
  assert.equal(classify(block(15), block(15), block(15)), 'usual');
});

test('unlearned and zero-curvature cases give 50:50 for every learned model', () => {
  const past = [{ quadratic: 0, linear: 0, state: 'usual', calendar: 'term' }];
  for (const list of [[], past]) {
    const fit = pressureForecast(curves, list, 'usual', 'term');
    assert.deepEqual(fit.weights, { global: 0.5, state: 0.5, calendarOnly: 0.5, calendar: 0.5 });
    assert.equal(fit.informative, 0);
    assert.deepEqual(fit.matched, { state: 0, calendar: 0, both: 0 });
    for (const key of ['fixed', 'global', 'state', 'calendarOnly', 'calendar']) {
      assert.deepEqual(fit.curves[key], Array(14).fill(0.5));
    }
    for (const name of ['all', 'recent', 'switched']) assert.deepEqual(fit.curves[name], curves[name]);
  }
});

test('matching factors multiply and an unknown calendar cannot match an unknown past calendar', () => {
  const past = [
    { quadratic: 1, linear: -2, state: 'single', calendar: 'term' },
    { quadratic: 1, linear: 0, state: 'usual', calendar: null },
  ];
  const fit = pressureForecast(curves, past, 'single', 'term');
  assert.equal(fit.informative, 2);
  assert.deepEqual(fit.matched, { state: 1, calendar: 1, both: 1 });
  close(fit.weights.global, 0.5);
  close(fit.weights.state, 7 / 12);
  close(fit.weights.calendarOnly, 7 / 12);
  close(fit.weights.calendar, 0.65);
  close(fit.curves.calendar[0], 0.1 + 0.8 * 0.65);
  const noCalendar = pressureForecast(curves, past, 'single', null);
  assert.equal(noCalendar.weights.calendar, noCalendar.weights.state);
  assert.equal(noCalendar.weights.calendarOnly, noCalendar.weights.global);
  assert.equal(noCalendar.matched.calendar, 0);
  const uniform = pressureForecast(curves, past.map(e => ({ ...e, state: 'single', calendar: 'term' })), 'single', 'term');
  assert.equal(new Set(Object.values(uniform.weights)).size, 1);
});

test('learned weights minimize the weighted worst excess plus two average-curvature penalties', () => {
  const past = [
    { quadratic: 0.2, linear: -0.21, state: 'single', calendar: 'term' },
    { quadratic: 0.8, linear: -1.30, state: 'usual', calendar: 'term' },
    { quadratic: 0.1, linear: 0.06, state: 'single', calendar: null },
  ];
  const { weights } = pressureForecast(curves, past, 'single', 'term');
  const factors = { global: [1, 1, 1], state: [2, 1, 2], calendarOnly: [2, 2, 1], calendar: [4, 2, 2] };
  for (const [mode, counts] of Object.entries(factors)) {
    const sum = counts.reduce((a, b) => a + b);
    const a = past.reduce((total, e, i) => total + e.quadratic * counts[i], 0) / sum;
    function objective(w) {
      const observed = past.reduce((total, e, i) => total + counts[i] * (e.quadratic * w ** 2 + e.linear * w), 0);
      return observed * past.length / sum + 2 * a * (w - 0.5) ** 2;
    }
    for (let k = 0; k <= 1000; k++) assert.ok(objective(weights[mode]) <= objective(k / 1000) + 1e-12);
  }
});
