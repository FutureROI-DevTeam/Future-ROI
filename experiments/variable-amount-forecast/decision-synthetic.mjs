import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { blockForecast } from './decision-block.mjs';

const SEED = 3522026;
const PEOPLE = 128;
const HISTORY = 28;
const DAYS = HISTORY + 14;
export const processes = {
  constant: 'Independent days with a person-specific rate uniform in [0.45,0.65); each activity is 90 minutes.',
  burst: 'Each week has 2–4 consecutive active weekday positions (cyclic) from a fixed personal phase; first 210 min, others 65.',
  alternate: 'Alternating weeks have 5 fixed weekday positions of 115 min or 1 of 35 min; first week and weekday phase vary by person.',
  change: 'After day 21 the rate/amount switch from 0.26/45 min to 0.72/110 min or vice versa, with equal chance.',
  restMissing: 'After activity P(study)=0.65; after 1 rest 0.38, longer rest 0.20. Sessions are 135 min after ≥2 rests, else 75. P(missing)=0.45 on rest and 0.08 on study.',
};

function stream(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

export function syntheticDiaries(scenario) {
  const group = Object.keys(processes).indexOf(scenario);
  if (group < 0) throw new Error('Unknown synthetic scenario');
  const observed = new Map(), oracle = new Map();
  // Separate continuous streams for behavior and reporting. Only future outcomes differ between
  // observed and oracle even when sparse recording makes a person's origin ineligible.
  const behavior = stream(SEED + 2 * group), recording = stream(SEED + 2 * group + 1);
  for (let person = 0; person < PEOPLE; person++) {
    const phase = Math.floor(behavior() * 7), highFirst = behavior() < 0.5;
    const constantRate = 0.45 + 0.2 * behavior();
    let run = 2, width = 0;
    const log = [], truth = [];
    for (let i = 0; i < DAYS; i++) {
      const weekday = (i % 7 - phase + 7) % 7;
      let minutes;
      switch (scenario) {
        case 'constant':
          minutes = behavior() < constantRate ? 90 : 0;
          break;
        case 'burst':
          if (i % 7 === 0) width = 2 + Math.floor(3 * behavior());
          minutes = weekday >= width ? 0 : weekday === 0 ? 210 : 65;
          break;
        case 'alternate': {
          const busy = (Math.floor(i / 7) % 2 === 0) === highFirst;
          minutes = weekday < (busy ? 5 : 1) ? (busy ? 115 : 35) : 0;
          break;
        }
        case 'change': {
          const busy = (i < 21) === highFirst;
          minutes = behavior() < (busy ? 0.72 : 0.26) ? (busy ? 110 : 45) : 0;
          break;
        }
        case 'restMissing': {
          const p = run === 0 ? 0.65 : run === 1 ? 0.38 : 0.20;
          minutes = behavior() < p ? (run >= 2 ? 135 : 75) : 0;
          run = minutes > 0 ? 0 : run + 1;
          break;
        }
      }
      const missing = scenario === 'restMissing' && recording() < (minutes === 0 ? 0.45 : 0.08);
      log.push(missing ? null : minutes);
      truth.push(i < HISTORY ? log[i] : minutes);
    }
    observed.set(person, log);
    oracle.set(person, truth);
  }
  return { observed, oracle };
}

async function evaluate(cohorts) {
  const { evaluateDiaries } = await import('./decision-evaluate.mjs');
  return Object.fromEntries(cohorts.map(([name, { observed, oracle }]) => [name, {
    observed: evaluateDiaries(observed, [HISTORY], HISTORY),
    ...(name === 'restMissing' ? { knownFuture: evaluateDiaries(oracle, [HISTORY], HISTORY) } : {}),
  }]));
}

function timings(values) {
  const ordered = values.toSorted((a, b) => a - b);
  return { calls: values.length, medianMs: ordered[Math.ceil(0.5 * ordered.length) - 1],
    p95Ms: ordered[Math.ceil(0.95 * ordered.length) - 1] };
}

function candidateBench(cohorts) {
  const histories = cohorts.flatMap(([, cohort]) => [...cohort.observed.values()].map(series => series.slice(0, HISTORY)))
    .filter(history => history.at(-1) !== null && history.some(x => x > 0));
  for (let i = 0; i < 50; i++) {
    const history = histories[Math.floor(i * histories.length / 50)];
    blockForecast(history, 600);
    blockForecast(history, 180, 30);
  }
  const actual = [], plan = [];
  const start = performance.now();
  for (const history of histories) {
    const begin = performance.now();
    blockForecast(history, 600);
    const middle = performance.now();
    blockForecast(history, 180, 30);
    const end = performance.now();
    actual.push(middle - begin);
    plan.push(end - middle);
  }
  const wallMs = performance.now() - start;
  const actualTiming = timings(actual), planTiming = timings(plan);
  return { warmupCallsPerTask: 50, wallMs, actual: actualTiming, plan: planTiming,
    bothBelow100ms: Math.max(actualTiming.p95Ms, planTiming.p95Ms) < 100,
    processPeakRssMiB: process.resourceUsage().maxRSS / 1024 };
}

async function main(args) {
  if (args.length > 1) throw new Error('Usage: decision-synthetic.mjs [--bench]');
  const mode = args[0];
  if (mode === '--bench') {
    const measure = part => JSON.parse(execFileSync(process.execPath, [fileURLToPath(import.meta.url), part], { encoding: 'utf8' }));
    return { node: process.version, platform: process.platform, arch: process.arch, p95BudgetMs: 100,
      candidate: measure('--candidate'), comparisonSuite: measure('--suite') };
  }
  const cohorts = Object.keys(processes).map(name => [name, syntheticDiaries(name)]);
  if (mode === '--candidate') return candidateBench(cohorts);
  if (mode === '--suite') {
    const start = performance.now();
    await evaluate(cohorts);
    return { wallMs: performance.now() - start, processPeakRssMiB: process.resourceUsage().maxRSS / 1024 };
  }
  if (mode) throw new Error('Usage: decision-synthetic.mjs [--bench]');
  return { seed: SEED, peoplePerScenario: PEOPLE, historyDays: HISTORY, futureDays: 14, processes,
    results: await evaluate(cohorts) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(await main(process.argv.slice(2))));
}
