import { assess, bootstrap, coverage } from './decision-score.mjs';
import { deadlineDifferences, meanBounds } from './direct-score.mjs';
import { quantileDay, rps } from './evaluate.mjs';
import { HORIZON } from './forecast.mjs';

const bounds = values => [Math.min(...values), Math.max(...values)];
const point = value => [value, value];
const rate = (n, total) => total ? n / total : null;
const deadline = (row, name) => quantileDay(row.curves[name], 0.8);

// Keep unrounded participant means for threshold checks and participant resampling.
export function byPerson(rows, measure) {
  const people = new Map();
  for (const row of rows) {
    const [lo, hi] = measure(row);
    if (!people.has(row.person)) people.set(row.person, [0, 0, 0]);
    const totals = people.get(row.person);
    totals[0] += lo;
    totals[1] += hi;
    totals[2]++;
  }
  return [...people.values()].map(([lo, hi, n]) => [lo / n, hi / n]);
}

function unroundedMean(pairs) {
  return [0, 1].map(i => rate(pairs.reduce((sum, pair) => sum + pair[i], 0), pairs.length));
}

function finishCoverage(rows, issued, name, onePerPerson) {
  const metric = coverage(issued, name, 0.8, onePerPerson);
  const finite = issued.filter(row => deadline(row, name) !== null);
  const weightedHits = byPerson(finite, row => {
    const q = deadline(row, name);
    return [Number(row.arrivals.at(-1) <= q), Number(row.arrivals[0] <= q)];
  });
  return {
    ...metric, denominator: rows.length, denominatorPeople: new Set(rows.map(row => row.person)).size,
    finiteRate: rate(finite.length, rows.length),
    personWeightedFiniteRate: meanBounds(byPerson(rows, row => point(Number(
      row.curves !== null && deadline(row, name) !== null))))[0],
    personWeightedFraction: meanBounds(weightedHits),
  };
}

function scoreModel(rows, issued, name, onePerPerson, absoluteRps) {
  const losses = issued.map(row => {
    const q = deadline(row, name) ?? HORIZON + 1;
    const early = row.arrivals.map(day => Math.max(0, day - q));
    const late = row.arrivals.map(day => Math.max(0, q - day));
    return { person: row.person, early: bounds(early), late: bounds(late),
      pinball: bounds(early.map((loss, i) => (4 * loss + late[i]) / 5)) };
  });
  const average = key => meanBounds(byPerson(losses, entry => entry[key]));
  return { p80: finishCoverage(rows, issued, name, onePerPerson), earlyDays: average('early'),
    lateDays: average('late'), pinball: average('pinball'), rps: absoluteRps };
}

function compare(issued, name, reference) {
  const losses = [], shared = [];
  for (const row of issued) {
    const candidate = deadline(row, name), baseline = deadline(row, reference);
    const delta = deadlineDifferences(row.arrivals, candidate, baseline);
    const distribution = row.arrivals.map(day => rps(row.curves[name], day) - rps(row.curves[reference], day));
    losses.push({ person: row.person, ...delta, rps: bounds(distribution) });
    if (candidate !== null && baseline !== null) {
      const hits = row.arrivals.map(day => Number(day <= candidate) - Number(day <= baseline));
      shared.push({ person: row.person, day: candidate - baseline, hits: bounds(hits) });
    }
  }
  const metric = key => byPerson(losses, entry => entry[key]);
  const early = metric('early'), pinball = metric('pinball');
  const shifts = byPerson(shared, row => point(row.day));
  return {
    deltaEarlyDays: unroundedMean(early), earlyBootstrap95: bootstrap(early),
    deltaLateDays: unroundedMean(metric('late')), deltaPinball: unroundedMean(pinball),
    pinballBootstrap95: bootstrap(pinball), deltaRps: unroundedMean(metric('rps')),
    shared: {
      occurrences: shared.length, people: shifts.length,
      earlier: shared.filter(row => row.day < 0).length, equal: shared.filter(row => row.day === 0).length,
      later: shared.filter(row => row.day > 0).length, meanDayDifference: unroundedMean(shifts)[0],
      hitDifference: [0, 1].map(i => shared.reduce((n, row) => n + row.hits[i], 0)),
      hitRateDifference: meanBounds(byPerson(shared, row => row.hits)),
    },
  };
}

export function summarizeSlowdown(rows, includeBlend = false) {
  const models = ['all', 'recent', 'switched'];
  const comparisons = [['switched', 'all'], ['recent', 'all'], ['switched', 'recent']];
  if (includeBlend) {
    models.push('blend');
    for (const other of ['all', 'recent', 'switched']) comparisons.push(['blend', other]);
  }
  return summarizeForecasts(rows, models, comparisons);
}

export function summarizeForecasts(rows, models, comparisons) {
  const origins = new Map();
  for (const { person, origin } of rows) {
    if (person == null || !Number.isInteger(origin) || origin < 1) throw new Error('Expected a person and origin');
    if (!origins.has(person)) origins.set(person, new Set());
    const dates = origins.get(person);
    if (dates.has(origin)) throw new Error('Duplicate participant origin');
    dates.add(origin);
  }
  const issued = rows.filter(row => row.curves !== null);
  const evaluated = assess(issued, models);
  const onePerPerson = origins.size === rows.length;
  return {
    people: origins.size, occurrences: rows.length, scoredPeople: evaluated.people, scored: issued.length,
    unknownOrigin: rows.length - issued.length,
    models: Object.fromEntries(models.map(name => [
      name, scoreModel(rows, issued, name, onePerPerson, evaluated.models[name].rps),
    ])),
    contrasts: Object.fromEntries(comparisons.map(([name, reference]) => [
      name + '-' + reference, compare(issued, name, reference),
    ])),
  };
}
