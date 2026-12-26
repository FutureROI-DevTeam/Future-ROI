import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Apply only to the single predeclared external population, one origin per person.
// Development and synthetic data never stand in for an unobserved component.
export function externalDecision(external, development, candidateP95Ms) {
  const guards = [development.liborius.tasks.actual.high, development.uncertainZeros.tasks.actual.high,
    development.theobald.tasks.actual.common];
  if (external) guards.push(external.tasks.actual.high);
  const guardResults = guards.map(g => ({ people: g.people, upper: g.contrasts['paired-iid'].deltaRps[1] }));
  const shared = { subgroupRps: guardResults.every(g => g.people < 30 || g.upper <= 0.02),
    runtime: Number.isFinite(candidateP95Ms) && candidateP95Ms < 100 };
  if (!external) return { recommendation: 'HELD', reason: 'EXTERNAL_UNAVAILABLE', checks: shared, guardResults };
  const { common } = external.tasks.actual;
  if (external.source !== 'theobald-2023-study3' || external.protocol !== 'decision-week-path-v1' ||
      external.inputSha256 !== 'ee7ca851d5ca0ded0ae11ae78b29ad83aa9f83885502b54eeb489213d750e816' ||
      external.origins.length !== 1 ||
      external.origins[0] !== 21 || external.historyDays !== 21 || common.people !== common.occurrences) {
    throw new Error('Expected registered Study 3 receipt, day 21, 21-day history and one origin per person');
  }
  const { p80 } = common.models.paired;
  const iidDates = common.models.iid.p80.finiteRate;
  const checks = { commonPeople: common.people >= 100,
    beatsIid: (common.contrasts['paired-iid'].bootstrap95?.[1] ?? Infinity) < -0.01,
    beatsRepeat: (common.contrasts['paired-repeat'].bootstrap95?.[1] ?? Infinity) < -0.01,
    finitePeople: p80.finitePeople >= 60,
    p80Band: p80.wilson95 !== null && p80.wilson95[0] >= 0.75 && p80.wilson95[1] <= 0.90,
    issueRate: p80.finiteRate !== null && iidDates !== null && p80.finiteRate >= iidDates - 0.10,
    ...shared };
  return { recommendation: Object.values(checks).every(Boolean) ? 'PROSPECTIVE_PILOT_ONLY' : 'HELD', checks,
    guardResults };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [devPath, benchPath, externalPath] = process.argv.slice(2);
  if (!devPath || !benchPath || process.argv.length > 5) {
    throw new Error('Usage: decision-gate.mjs <development.json> <bench.json> [study3.json]');
  }
  const read = path => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  const bench = read(benchPath).candidate;
  console.log(JSON.stringify(externalDecision(externalPath ? read(externalPath) : null, read(devPath),
    Math.max(bench.actual.p95Ms, bench.plan.p95Ms))));
}
