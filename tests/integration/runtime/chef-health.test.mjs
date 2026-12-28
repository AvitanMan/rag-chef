import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

const base = new URL(process.env.RAG_CHEF_TEST_BASE_URL);
const model = new URL(process.env.RAG_CHEF_TEST_MODEL_URL);
if (!["127.0.0.1", "localhost"].includes(base.hostname) || base.port === "3000" || model.hostname !== "127.0.0.1") {
  throw new Error("Run the health checks against the disposable integration preview and model stub.");
}

async function modelControl(values) {
  const options = values && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(values) };
  const response = await fetch(new URL("/__test/control", model), { ...options, signal: AbortSignal.timeout(3_000) });
  assert.equal(response.status, 200);
  return response.json();
}

async function kitchen() {
  const response = await fetch(new URL("/api/kitchen", base));
  assert.equal(response.status, 200);
  return response.json();
}

beforeEach(() => modelControl({ resetCalls: true }));
afterEach(() => modelControl({ release: true, resetCalls: true }));

test("local health reaches the private Chef worker and reports actual model capabilities", async () => {
  const before = await kitchen();
  const response = await fetch(new URL("/api/health?provider=ollama&model=test-model", base));
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /no-store/);
  const health = await response.json();
  assert.equal(health.ok, true);
  assert.partialDeepStrictEqual(health.providers.ollama, { reachable: true, baseUrl: model.origin });
  for (const capability of ["generation", "verification"]) {
    assert.partialDeepStrictEqual(health.capabilities[capability], { ready: true, model: "test-model" });
  }
  assert.equal(health.capabilities.embeddings.ready, false);
  assert.deepEqual((await modelControl()).calls.map(call => call.path), ["/api/tags"]);
  assert.deepEqual(await kitchen(), before);
});

test("invalid health providers are rejected before probing or changing the kitchen", async () => {
  const before = await kitchen();
  const response = await fetch(new URL("/api/health?provider=unsupported&model=test-model", base));
  assert.equal(response.status, 400);
  assert.match(response.headers.get("cache-control"), /no-store/);
  assert.equal((await response.json()).error.code, "invalid_provider");
  assert.deepEqual((await modelControl()).calls, []);
  assert.deepEqual(await kitchen(), before);
});

test("service readiness checks all private workers without model calls and public trace IDs cannot be chosen", async () => {
  const before = await kitchen();
  const supplied = "11111111-1111-4111-8111-111111111111";
  const response = await fetch(new URL("/api/admin/services", base), {
    headers: { "x-request-id": supplied, "x-rag-chef-request-id": supplied },
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /no-store/);
  const id = response.headers.get("x-request-id");
  assert.match(id, /^[a-f0-9-]{36}$/);
  assert.notEqual(id, supplied);
  const report = await response.json();
  assert.equal(report.ok, true);
  for (const service of ["gateway", "catalog", "chef", "kitchen"]) {
    assert.partialDeepStrictEqual(report.services[service], { ok: true, service, protocol: 1, controls: 1, schema: 10 });
  }
  assert.deepEqual((await modelControl()).calls, []);
  assert.deepEqual(await kitchen(), before);
});

test("concurrent Chef requests share provider capacity and recover after held operations finish", async () => {
  const before = await kitchen();
  const ask = timeout => fetch(new URL("/api/chef", base), {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: "Tomato Rice", provider: "ollama" }), signal: AbortSignal.timeout(timeout),
  });
  await modelControl({ mode: "hold" });
  const pending = Promise.allSettled([ask(15_000), ask(15_000)]);
  try {
    const deadline = performance.now() + 5_000;
    for (;;) {
      const { pending: held } = await modelControl();
      // The probe that first sees both requests can itself finish too late.
      assert.ok(performance.now() < deadline, "Expected to observe both requests held at the model within five seconds");
      if (held === 2) break;
      await delay(25);
    }
    const blocked = await ask(5_000);
    assert.equal(blocked.status, 429);
    assert.equal((await blocked.json()).error.code, "service_busy");
    assert.ok(Number(blocked.headers.get("retry-after")) >= 1);
    assert.equal((await modelControl()).calls.filter(call => call.path === "/api/chat").length, 2);
  } finally {
    await modelControl({ release: true });
    for (const result of await pending) {
      if (result.status === "rejected") throw result.reason;
      assert.equal(result.value.status, 200);
      await result.value.arrayBuffer();
    }
  }
  const recovered = await ask(10_000);
  assert.equal(recovered.status, 200);
  assert.equal((await recovered.json()).generation, "ai");
  assert.ok((await modelControl()).calls.filter(call => call.path === "/api/chat").length > 2);
  assert.deepEqual(await kitchen(), before);
});
