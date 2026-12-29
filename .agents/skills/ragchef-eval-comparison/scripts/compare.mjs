// Read local reports only. Case differences are diagnostics, not a release verdict.
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { summarizeRagResults } from "../../../../tools/recipes/evaluation-grading.mjs";
import { journeyCases } from "../../../../tools/recipes/journey-cases.mjs";
import { ragCases } from "../../../../tools/recipes/rag-cases.mjs";

function check(condition, reason) {
  if (!condition) throw new Error(reason);
}

function matchIds(actual, expected, scope) {
  const ids = actual.map(row => row.id);
  const set = new Set(ids);
  const missing = expected.filter(id => !set.has(id));
  const extra = ids.filter(id => !expected.includes(id));
  const duplicates = [...set].filter(id => ids.indexOf(id) !== ids.lastIndexOf(id));
  check(!missing.length && !extra.length && !duplicates.length,
    `${scope} missing [${missing}], unexpected [${extra}], duplicated [${duplicates}]`);
}

function outcome(row) {
  check(typeof row.passed === "boolean", `Missing check result for ${row.id}`);
  if (row.executed === false) return "blocked";
  if (row.error) return "error";
  if (row.answerStatus === "unverified") return row.passed && row.withheldSafely ? "permitted withholding" : "unexpected withholding";
  return row.passed ? "pass" : "fail";
}

function readRun(path) {
  const r = JSON.parse(readFileSync(path, "utf8"));
  const { reportVersion, labelsSha256, evaluationSha256, corpusSha256, sourceSha256, modelDigest, gatesPassed } = r;
  const suite = r.journeys ? "journeys" : r.originalChecks ? "grounding" : "rag";
  check(reportVersion === (suite === "rag" ? 2 : 3), "Expected RAG v2, grounding v3 or journeys v3");
  const inputs = { suite, labelsSha256, evaluationSha256 };
  const build = { sourceSha256, modelDigest };
  if (suite !== "rag") Object.assign(inputs, { corpusSha256, ollamaVersion: r.ollamaVersion });
  if (suite !== "grounding") inputs.embeddingDigest = r.embeddingDigest ?? r.embeddingModel?.digest;
  for (const [key, value] of Object.entries({ ...inputs, ...build, generatedAt: r.generatedAt })) {
    check(typeof value === "string" && value.trim(), `Missing ${key}`);
  }
  check(typeof gatesPassed === "boolean", "Missing native gate result");
  const cases = new Map();
  let summary;
  if (suite === "rag") {
    const grade = summarizeRagResults(r.results);
    check(grade.caseCoverage.valid, "Invalid RAG cases " + JSON.stringify(grade.caseCoverage));
    check(grade.gatesPassed === gatesPassed, "RAG gate disagrees with current grader");
    for (const row of r.results) {
      const label = ragCases.find(item => item.id === row.id);
      const changed = Object.keys(label).find(field => row[field] !== label[field]);
      check(!changed, `Case ${row.id} differs from the fixture in ${changed}`);
      const key = row.split + "/" + row.id;
      cases.set(key + "/claim", row.accepted === row.supported ? "pass" : row.supported ? "false rejection" : "false acceptance");
      if (row.supported) cases.set(key + "/evidence", row.evidenceHit ? "pass" : "miss");
    }
    summary = { gates: grade.gates, verificationP95Ms: r.latency?.p95Ms };
  } else if (suite === "grounding") {
    const coverage = r.summary?.caseCoverage;
    check(coverage?.valid && coverage.expected === 14 && r.results.length === 14, "Incomplete grounding coverage");
    for (const row of r.results) {
      check(row.id && !cases.has(row.id), "Missing or duplicate grounding ID " + row.id);
      cases.set(row.id, outcome(row));
    }
    const counts = group => ({ passed: group.usefulAnswers.passed, total: group.usefulAnswers.total });
    summary = { unchanged: r.unchanged, originalUseful: counts(r.originalChecks), focusedUseful: counts(r.focusedCooking) };
  } else {
    check(r.complete && r.fullSuite && r.catalog === "fixtures", "Use complete fixture journeys only");
    check(Number.isFinite(r.latencyBudgetMs), "Missing latency budget");
    inputs.latencyBudgetMs = r.latencyBudgetMs;
    matchIds(r.journeys, journeyCases.map(j => j.id), "Journeys");
    for (const journey of r.journeys) {
      const steps = journeyCases.find(item => item.id === journey.id).steps;
      matchIds(journey.steps, steps.map(s => s.id), journey.id);
      for (const step of journey.steps) {
        const kind = steps.find(s => s.id === step.id).action ? "action" : "ask";
        check(step.kind === kind && typeof step.executed === "boolean", "Invalid journey step " + step.id);
        cases.set([journey.id, kind, step.id].join("/"), outcome(step));
      }
    }
    summary = { catalogUnchanged: r.catalogUnchanged, kitchen: r.summary.kitchenChecks,
      unreliable: r.summary.unreliableTimings, modelAttempted: r.summary.latency.modelAttempted };
  }
  return { inputs, build, generatedAt: r.generatedAt, cases, summary: { gatesPassed, ...summary } };
}

function compare(args) {
  const split = args.indexOf("--vs");
  check(split > 0 && args.length === split * 2 + 1, "Supply the same number of reports on each side of --vs");
  const paths = args.filter((_, i) => i !== split);
  const runs = paths.map(path => {
    try { return readRun(path); }
    catch (error) { throw new Error(path + " — " + error.message); }
  });
  const [base] = runs, candidate = runs[split];
  const ids = [...base.cases.keys()].sort();
  const seen = new Set();
  for (const [i, run] of runs.entries()) {
    const difference = Object.keys(base.inputs).find(k => !isDeepStrictEqual(base.inputs[k], run.inputs[k]));
    check(!difference, `${paths[i]} differs in ${difference}`);
    check(isDeepStrictEqual(run.build, i < split ? base.build : candidate.build), "Mixed source or model within a group");
    check(!seen.has(run.generatedAt), "Duplicate run timestamp " + run.generatedAt);
    seen.add(run.generatedAt);
    matchIds([...run.cases.keys()].map(id => ({ id })), ids, paths[i]);
  }
  const findings = [];
  for (const id of ids) {
    const states = runs.map(run => run.cases.get(id));
    if (states.every(state => state === "pass")) continue;
    const before = states.slice(0, split), after = states.slice(split);
    findings.push({ id, before, after, unstableBefore: new Set(before).size > 1, unstableAfter: new Set(after).size > 1 });
  }
  return { suite: base.inputs.suite, trialsPerSide: split, baseline: base.build, candidate: candidate.build,
    reports: runs.map((r, i) => ({ file: paths[i], ...r.summary })), findings };
}

try {
  console.log(JSON.stringify(compare(process.argv.slice(2)), null, 2));
} catch (error) {
  console.error("Comparison unavailable. " + error.message);
  process.exitCode = 1;
}
