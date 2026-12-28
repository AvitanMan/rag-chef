import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createSourceLoader } from "../../../tools/testing/load-source.mjs";
import { createSqliteD1 } from "../../support/sqlite-d1.mjs";

const sources = await createSourceLoader({ name: "database-clock" });
const { createRuntimeAdmissionStore, MODEL_PERMIT_LEASE_MS } = await sources.import("app/lib/runtime-admission.ts");
const { createCatalogJobStore, CATALOG_JOB_LEASE_MS } = await sources.import("app/lib/catalog-job-store.ts");
const sql = await createSqliteD1();
after(async () => { sql.close(); await sources.dispose(); });

// Use SQLite's own values for two adjacent instants. Injecting a store clock
// would bypass the conversion from Julian days to integer milliseconds.
const boundary = Date.parse("2030-01-02T00:01:00.000Z");
const julian = ms => sql.db.prepare("SELECT julianday(?) AS value").get(new Date(ms).toISOString()).value;
const preceding = julian(boundary - 1), exact = julian(boundary);
let databaseTime;
sql.db.function("julianday", input => {
  assert.equal(input, "now");
  return databaseTime;
});

test("Chef usage rolls over on the first millisecond of the new database minute", async () => {
  const store = createRuntimeAdmissionStore({ db: async () => sql.binding, setting: () => undefined });
  const household = { mode: "hosted", householdId: "kitchen" };
  const limits = { minute: 1, day: 3 };
  databaseTime = preceding;
  await store.authorizeChefUsage(household, limits);
  databaseTime = exact;
  await store.authorizeChefUsage(household, limits);
  await assert.rejects(store.authorizeChefUsage(household, limits), { code: "usage_limit_exceeded" });
  const permit = await store.acquireModelPermit("ollama");
  assert.equal(permit.expiresAt, boundary + MODEL_PERMIT_LEASE_MS);
});

test("a Catalog write lease stops authorizing writes at the exact database expiry", async () => {
  const options = { db: async () => sql.binding, access: async () => ({ mode: "local", adminEmails: [] }) };
  const setup = createCatalogJobStore({ ...options, now: () => boundary - CATALOG_JOB_LEASE_MS });
  const { job } = await setup.enqueue({ actorId: "local-admin", actorMode: "local", requestId: "request", input: { kind: "demo" } });
  const lease = await setup.claim(job.id);
  const guard = await createCatalogJobStore(options).writeGuard(lease.fence);
  const permitted = () => sql.db.prepare(`SELECT ${guard.sql} AS permitted`).get(...guard.bindings).permitted;
  databaseTime = preceding;
  assert.equal(permitted(), 1);
  databaseTime = exact;
  assert.equal(permitted(), 0);
});
