import assert from "node:assert/strict";
import test from "node:test";
import { catalogReport } from "../../tools/testing/catalog-check.mjs";

function capture() {
  const samples = Array.from({ length: 21 }, (_, i) => ({
    warmup: i === 0, requestId: "request-" + i, requests: 1, status: 200, modelCalls: 0, replyMs: i || 5000,
  }));
  const reads = samples.flatMap(({ requestId }) => [
    { requestId, method: "search", count: 20, durationMs: 7, bytes: 45 },
    { requestId, method: "list", full: true, count: 20, durationMs: 3, bytes: 720 },
  ]);
  return { samples, reads };
}

test("catalog timing separates the last read and excludes the warm-up from nearest-rank percentiles", () => {
  const { samples, reads } = capture();
  const report = catalogReport(20, "test", samples, reads);
  assert.equal(report.failures, 0);
  assert.deepEqual(report.replyMs, { p50: 10, p95: 19 });
  assert.equal(report.lookupMs.p50, 7);
  assert.equal(report.finalReadMs.p50, 3);
  assert.equal(report.finalReadBytes.p95, 720);
  assert.throws(() => catalogReport(20, "test", samples.slice(1), reads), /warm-up/);
});

test("missing, repeated or incorrectly attributed catalog reads cannot pass", () => {
  const { samples, reads } = capture();
  reads[3].count = 500;
  reads[5].full = false;
  delete reads[7].bytes;
  reads.push(reads[9]);
  samples[5].requestId = samples[6].requestId;
  reads.splice(15, 1);
  const report = catalogReport(20, "test", samples, reads);
  assert.equal(report.failures, 7);
  assert.ok(report.samples.slice(1, 8).every(row => row.failure === "catalog reads"));
});

test("an unexpected model call or incorrect reply counts as a failure and stays in the report", () => {
  const { samples, reads } = capture();
  samples[1].modelCalls = 1;
  samples[2].requests = 2;
  delete samples[3].replyMs;
  const report = catalogReport(20, "test", samples, reads);
  assert.equal(report.failures, 3);
  assert.equal(report.modelCalls, 1);
  assert.equal(report.samples[1].failure, "model calls");
  assert.equal(report.samples[2].failure, "incorrect reply");
  assert.equal(report.samples[3].failure, "incorrect reply");
});

test("the selected benchmark rejects full, wrong-recipe and incorrectly sized reads", () => {
  const { samples, reads } = capture();
  for (const read of reads.filter(row => row.method === "list")) {
    Object.assign(read, { full: false, selected: true, count: 1 });
  }
  const result = catalogReport(20, "test", structuredClone(samples), reads, "selected");
  assert.equal(result.expectedRead, "selected");
  assert.equal(result.failures, 0);
  assert.equal(catalogReport(20, "test", structuredClone(samples), reads, "full").failures, 20);
  Object.assign(reads[3], { full: true, selected: false, count: 20 });
  reads[5].selected = false;
  reads[7].count = 2;
  reads[9].full = true;
  assert.equal(catalogReport(20, "test", samples, reads, "selected").failures, 4);
});
