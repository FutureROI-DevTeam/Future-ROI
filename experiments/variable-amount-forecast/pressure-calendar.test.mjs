import assert from 'node:assert/strict';
import test from 'node:test';
import { liboriusCalendar, minesCalendar } from './pressure-calendar.mjs';

const firstDay = '2023-01-10';
const observed = [[0, 121], [222, 336], [362, 484]];
const offset = date => (Date.parse(date) - Date.parse(firstDay)) / 86_400_000;
const mines = date => minesCalendar(offset(date), observed, firstDay);

test('the Liborius lecture boundary falls between raw day 83 and 84', () => {
  assert.equal(liboriusCalendar(70), 'ordinary');
  assert.equal(liboriusCalendar(71), 'mixed');
  assert.equal(liboriusCalendar(83), 'mixed');
  assert.equal(liboriusCalendar(84), 'special');
  assert.equal(liboriusCalendar(140), 'special');
  assert.equal(liboriusCalendar(141), null);
});

test('Mines uses the first future day and the actual academic dates in each term', () => {
  assert.equal(mines('2023-03-04'), 'ordinary'); // March 17 is the 14th day.
  assert.equal(mines('2023-03-05'), 'mixed'); // March 18 begins spring break.
  assert.equal(mines('2023-10-18'), 'ordinary'); // Fall break ended October 17.
  assert.equal(mines('2023-11-10'), 'mixed'); // Thanksgiving break begins November 22.
  assert.equal(mines('2024-02-07'), 'mixed'); // February 20 is the 14th day.
  assert.equal(mines('2024-04-13'), 'ordinary'); // Only Friday of E-Days was a no-class day.
  assert.equal(mines('2023-04-27'), 'mixed'); // Ends on the last final.
});

test('follow-up must stay within both the recorded semester and its published dates', () => {
  assert.equal(mines('2023-04-28'), null);
  assert.equal(mines('2023-07-01'), null);
  assert.equal(mines('2023-12-01'), null); // Diary stops December 11.
  assert.equal(minesCalendar(offset('2023-12-04'), [[0, 500]], firstDay), null);
  assert.equal(minesCalendar(70, observed, '2023-02-30'), null);
});
