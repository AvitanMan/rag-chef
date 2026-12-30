import { attachKitchenBinding } from "../../support/kitchen-binding.mjs";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { readFile } from "node:fs/promises";
import { createHmac } from "node:crypto";
import { createSourceLoader } from "../../../tools/testing/load-source.mjs";
import { createSqliteD1 } from "../../support/sqlite-d1.mjs";
import { attachCatalogReadBinding } from "../../support/catalog-binding.mjs";
import { attachChefBinding } from "../../support/chef-binding.mjs";

const sources = await createSourceLoader({ name: "recipe-import", externals: { "cloudflare:workers": "export const env = { DB: undefined };" } });
const sql = await createSqliteD1();
const { db } = sql;
const routes = {
  route: "admin/recipes/import", "catalog-route": "recipes/catalog", "chef-route": "chef", "health-route": "health",
  "admin-route": "admin/catalog", "metadata-route": "admin/recipes/metadata", "search-route": "recipes",
};
const load = name => sources.import(routes[name] ? `app/api/${routes[name]}/route.ts` : `app/lib/${name}.ts`);
const { env } = await sources.import("cloudflare:workers");
env.DB = sql.binding;
let workerBindings = env;
await attachCatalogReadBinding(sources, env);
await attachKitchenBinding(sources, env, { bindings: () => workerBindings, readOnly: true });
await attachChefBinding(sources, env, { bindings: () => workerBindings });
const importRoute = await load("route");
// Existing content/permission assertions inspect the terminal execution result.
// The real HTTP route enqueues first; the isolated worker is driven explicitly.
async function finishCatalogPost(handler, request) {
  const response = await handler(request);
  if (response.status !== 202) return response;
  const accepted = await response.json();
  assert.ok(accepted.job.id); assert.equal(accepted.statusUrl, `/api/admin/catalog/jobs/${accepted.job.id}`);
  const { drainCatalogJobs } = await load("catalog-job-runner");
  await drainCatalogJobs({ jobId: accepted.job.id, limit: 1 });
  const statusRoute = await sources.import("app/api/admin/catalog/jobs/[id]/route.ts");
  const status = await statusRoute.GET(new Request(new URL(accepted.statusUrl, request.url), { headers: request.headers }), { params: Promise.resolve({ id: accepted.job.id }) });
  assert.equal(status.status, 200);
  const { job } = await status.json();
  assert.equal(job.status, "succeeded", JSON.stringify(job.error));
  return Response.json(job.result);
}
const route = { ...importRoute, POST: request => finishCatalogPost(importRoute.POST, request) };
const importer = await load("recipe-import");
const store = await load("recipe-store");
const embeddings = await load("recipe-embeddings");
const kitchen = await load("kitchen-store");
const state = await load("kitchen-state");
const quantities = await load("quantities");
const search = await load("catalog-search");
const catalogRoute = await load("catalog-route");
const chefRoute = await load("chef-route");
const healthRoute = await load("health-route");
const rawAdminRoute = await load("admin-route");
const adminRoute = { ...rawAdminRoute, POST: request => finishCatalogPost(rawAdminRoute.POST, request) };
const chefSchema = await load("chef-schema");
const constraintRules = await load("recipe-constraints");
const metadataRoute = await load("metadata-route");
const searchRoute = await load("search-route");
const originalFetch = globalThis.fetch;
let modelCalls = 0;
beforeEach(() => {
  workerBindings = env;
  delete env.CATALOG_TASKS;
  if (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='catalog_jobs'").get()) db.exec("DELETE FROM catalog_jobs");
  db.exec("DELETE FROM recipe_embeddings; DELETE FROM recipes; DELETE FROM recipe_sync_runs; DELETE FROM recipe_sources; DELETE FROM kitchen_state;");
  sql.intercept(undefined); sql.queries.length = 0;
  delete process.env.CATALOG_ADMIN_TOKEN;
  modelCalls = 0;
  globalThis.fetch = async () => { modelCalls++; return Response.json({ embeddings: [[1, 2, 3]] }); };
});
after(async () => { globalThis.fetch = originalFetch; db.close(); await sources.dispose(); });

async function draft(index = 0, overrides = {}) {
  const data = {
    sourceUrl: `https://en.wikibooks.org/wiki/Cookbook:Test_Rice_${index}`,
    title: `Test rice ${index}`, ingredients: [{ name: "rice", measure: "1 ½ cups" }],
    instructions: ["Rinse rice. Use cold water. Drain.", "Cook rice until tender."], servings: 4, ...overrides,
  };
  return { ...data, reviewed: true, reviewHash: await embeddings.sha256Hex(JSON.stringify({ ...data, servings: data.servings ?? null })) };
}
function req(recipes, options = {}) {
  return new Request(options.url || "http://localhost:3000/api/admin/recipes/import", { method: "POST", headers: { "content-type": "application/json", ...options.headers }, body: JSON.stringify({ recipes, ...(options.retry ? { retryEmbeddingsOnly: true } : {}) }) });
}
async function importOne(value) {
  const response = await route.POST(req([value]));
  assert.equal(response.status, 200);
  return (await response.json()).results[0];
}

async function jobStatus(accepted, request = new Request(`http://localhost:3000${accepted.statusUrl}`)) {
  const statusRoute = await sources.import("app/api/admin/catalog/jobs/[id]/route.ts");
  return statusRoute.GET(request, { params: Promise.resolve({ id: accepted.job.id }) });
}

test("catalog acceptance persists before queue publication and status reads never execute ingestion", async () => {
  const value = await draft(), publications = [];
  env.CATALOG_TASKS = { async send(message) {
    publications.push(message);
    assert.equal(db.prepare("SELECT status FROM catalog_jobs WHERE id=?").get(message.jobId).status, "queued");
    assert.equal(db.prepare("SELECT count(*) AS n FROM recipes").get().n, 0);
    throw new Error("Queue publication interrupted");
  } };
  const request = () => req([value], { headers: { "Idempotency-Key": "one-reviewed-import" } });
  const response = await importRoute.POST(request()); assert.equal(response.status, 202);
  const accepted = await response.json(); assert.equal(accepted.job.status, "queued"); assert.equal(accepted.job.attempts, 0);
  assert.equal(publications.length, 1); assert.equal(modelCalls, 0);
  sql.queries.length = 0;
  const progress = await jobStatus(accepted); assert.equal(progress.status, 200); assert.equal(progress.headers.get("cache-control"), "no-store");
  const report = await progress.json(); assert.equal(report.job.status, "queued"); assert.equal(report.job.input, undefined);
  assert.ok(sql.queries.every(({ sql }) => /^\s*SELECT\b/i.test(sql)), "status polling cannot perform queued work");
  assert.equal(modelCalls, 0); assert.equal(db.prepare("SELECT count(*) AS n FROM recipes").get().n, 0);
  const repeated = await importRoute.POST(request()); assert.equal(repeated.status, 202); assert.equal((await repeated.json()).job.id, accepted.job.id);
  assert.equal(db.prepare("SELECT count(*) AS n FROM catalog_jobs").get().n, 1);
  const changed = await importRoute.POST(req([await draft(1)], { headers: { "Idempotency-Key": "one-reviewed-import" } }));
  assert.equal(changed.status, 409); assert.equal((await changed.json()).error.code, "CATALOG_REQUEST_ID_REUSED");
  const finished = await finishCatalogPost(importRoute.POST, request()); assert.equal(finished.status, 200); assert.equal((await finished.json()).results[0].status, "saved");
  assert.equal((await (await jobStatus(accepted)).json()).job.status, "succeeded");
  assert.equal(db.prepare("SELECT count(*) AS n FROM recipes").get().n, 1);
});

test("a source revoked while ingestion is queued cannot be reapproved by the later worker", async () => {
  await store.upsertApprovedRecipeSource(importer.WIKIBOOKS_SOURCE);
  const response = await importRoute.POST(req([await draft()])); assert.equal(response.status, 202);
  const accepted = await response.json();
  db.exec("UPDATE recipe_sources SET approval_status='revoked',allow_embed=0");
  const { drainCatalogJobs } = await load("catalog-job-runner"); await drainCatalogJobs({ jobId: accepted.job.id });
  const report = await (await jobStatus(accepted)).json();
  assert.equal(report.job.status, "failed"); assert.equal(report.job.error.code, "SOURCE_DISABLED");
  assert.equal(db.prepare("SELECT approval_status FROM recipe_sources").get().approval_status, "revoked");
  assert.equal(db.prepare("SELECT count(*) AS n FROM recipes").get().n, 0); assert.equal(modelCalls, 0);
});

test("busy model capacity queues a correlated durable retry and preserves saved recipe content", async t => {
  const logs = [];
  t.mock.method(console, "info", entry => logs.push(JSON.parse(entry)));
  env.MODEL_OLLAMA_CONCURRENCY = "1";
  const { acquireModelPermit, releaseModelPermit } = await load("runtime-admission");
  const { drainCatalogJobs } = await load("catalog-job-runner");
  const permit = await acquireModelPermit("ollama");
  globalThis.fetch = async (_url, init) => { modelCalls++; return Response.json({ embeddings: JSON.parse(init.body).input.map(() => [1, 2, 3]) }); };
  try {
    const response = await importRoute.POST(req([await draft()], { headers: { "Idempotency-Key": "busy-import" } }));
    assert.equal(response.status, 202); const accepted = await response.json();
    const started = Date.now(); await drainCatalogJobs({ jobId: accepted.job.id });
    const failed = (await (await jobStatus(accepted)).json()).job;
    assert.equal(failed.status, "queued"); assert.equal(failed.error.code, "service_busy"); assert.equal(failed.attempts, 1);
    assert.ok(failed.availableAt >= started + 300_000); assert.equal(modelCalls, 0);
    const saved = db.prepare("SELECT id,version,normalized_content_sha256,updated_at FROM recipes ORDER BY id").all(); assert.equal(saved.length, 1);
    await releaseModelPermit(permit);
    db.prepare("UPDATE catalog_jobs SET available_at=? WHERE id=?").run(Date.now() - 1, accepted.job.id);
    await drainCatalogJobs({ jobId: accepted.job.id });
    const finished = (await (await jobStatus(accepted)).json()).job;
    assert.equal(finished.status, "succeeded"); assert.equal(finished.attempts, 2); assert.ok(modelCalls > 0);
    assert.deepEqual(db.prepare("SELECT id,version,normalized_content_sha256,updated_at FROM recipes ORDER BY id").all(), saved);
    const attempts = logs.filter(entry => entry.operation === "catalog.job.run");
    assert.deepEqual(attempts.map(entry => [entry.status, entry.attempt]), [[429, 1], [200, 2]]);
    assert.ok(attempts.every(entry => entry.requestId === accepted.job.id && entry.jobId === accepted.job.id));
    assert.ok(logs.some(entry => entry.operation === "model.embedding" && entry.status === 429 && entry.jobId === accepted.job.id));
  } finally { await releaseModelPermit(permit); delete env.MODEL_OLLAMA_CONCURRENCY; }
});

test("a failed indexing batch retains completed vectors and its durable retry skips them", async () => {
  for (let index = 0; index < 10; index++) await importOne(await draft(index));
  const recipesBefore = db.prepare("SELECT * FROM recipes").all();
  db.exec("DELETE FROM recipe_embeddings");
  const providerBatches = [];
  globalThis.fetch = async (_url, options) => {
    const body = JSON.parse(options.body); providerBatches.push(body.input.length);
    assert.ok(body.input.length <= 8);
    if (providerBatches.length === 3) throw new Error("Embedding provider interrupted");
    return Response.json({ embeddings: body.input.map(() => [1, 2, 3]) });
  };
  const queued = await rawAdminRoute.POST(new Request("http://localhost:3000/api/admin/catalog", { method: "POST", body: JSON.stringify({ embeddingsOnly: true }) }));
  assert.equal(queued.status, 202); const accepted = await queued.json();
  const { drainCatalogJobs } = await load("catalog-job-runner");
  await drainCatalogJobs({ jobId: accepted.job.id });
  const interrupted = (await (await jobStatus(accepted)).json()).job;
  assert.equal(interrupted.status, "queued"); assert.equal(interrupted.attempts, 1); assert.equal(interrupted.error.code, "EMBEDDING_PROVIDER_FAILED");
  assert.ok(interrupted.availableAt > interrupted.updatedAt);
  assert.deepEqual(providerBatches, [8, 8, 8]);
  const completed = db.prepare("SELECT * FROM recipe_embeddings ORDER BY recipe_id,kind,chunk_index").all();
  assert.equal(completed.length, 16, "each complete provider batch is persisted before the later failure");
  assert.equal((await drainCatalogJobs({ jobId: accepted.job.id })).processed, 0, "retry waits until its durable backoff expires");
  db.prepare("UPDATE catalog_jobs SET available_at=? WHERE id=?").run(Date.now() - 1, accepted.job.id);
  providerBatches.length = 0;
  globalThis.fetch = async (_url, options) => {
    const body = JSON.parse(options.body); providerBatches.push(body.input.length);
    return Response.json({ embeddings: body.input.map(() => [1, 2, 3]) });
  };
  await drainCatalogJobs({ jobId: accepted.job.id });
  const finished = (await (await jobStatus(accepted)).json()).job;
  assert.equal(finished.status, "succeeded"); assert.equal(finished.attempts, 2);
  assert.deepEqual(providerBatches, [8, 2, 4], "retry does not request the already persisted search or step vectors");
  assert.equal(db.prepare("SELECT count(*) AS n FROM recipe_embeddings").get().n, 30);
  for (const prior of completed) assert.deepEqual(db.prepare("SELECT * FROM recipe_embeddings WHERE recipe_id=? AND kind=? AND chunk_index=?").get(prior.recipe_id, prior.kind, prior.chunk_index), prior);
  assert.deepEqual(db.prepare("SELECT * FROM recipes").all(), recipesBefore);
});

test("an import retry after capacity rejection cannot revert a newer reviewed recipe or its vectors", async () => {
  env.MODEL_OLLAMA_CONCURRENCY = "1";
  const { acquireModelPermit, releaseModelPermit } = await load("runtime-admission");
  const { drainCatalogJobs } = await load("catalog-job-runner");
  const permit = await acquireModelPermit("ollama");
  try {
    const response = await importRoute.POST(req([await draft()], { headers: { "Idempotency-Key": "old-reviewed-import" } }));
    const accepted = await response.json(); assert.equal(response.status, 202);
    await drainCatalogJobs({ jobId: accepted.job.id });
    assert.equal((await (await jobStatus(accepted)).json()).job.error.code, "service_busy");
    assert.equal(modelCalls, 0);
    await releaseModelPermit(permit);
    const newer = await importOne(await draft(0, { title: "New reviewed rice", ingredients: [{ name: "rice", measure: "900 g" }] }));
    assert.equal(newer.version, 2); assert.equal(newer.embedding, "ready");
    const snapshot = () => Object.fromEntries(["recipes", "recipe_ingredients", "recipe_instruction_sections", "recipe_instruction_steps", "recipe_embeddings"]
      .map(table => [table, db.prepare(`SELECT * FROM ${table}`).all()]));
    const before = snapshot(), callsBefore = modelCalls;
    db.prepare("UPDATE catalog_jobs SET available_at=? WHERE id=?").run(Date.now() - 1, accepted.job.id);
    await drainCatalogJobs({ jobId: accepted.job.id });
    const finished = (await (await jobStatus(accepted)).json()).job;
    assert.equal(finished.status, "failed"); assert.equal(finished.attempts, 2);
    assert.equal(finished.error.code, "CATALOG_JOB_RECIPE_CHANGED");
    assert.deepEqual(snapshot(), before); assert.equal(modelCalls, callsBefore);
    assert.equal((await drainCatalogJobs({ jobId: accepted.job.id })).processed, 0);
  } finally { await releaseModelPermit(permit); delete env.MODEL_OLLAMA_CONCURRENCY; }
});

test("invalid request identities and unauthorized status reads cannot create or expose catalog work", async () => {
  const value = await draft();
  for (const key of ["", " ", "a".repeat(201)]) assert.equal((await importRoute.POST(req([value], { headers: { "Idempotency-Key": key } }))).status, 400);
  assert.equal(db.prepare("SELECT count(*) AS n FROM catalog_jobs").get().n, 0);
  const jobs = await load("catalog-job-store");
  const { job } = await jobs.enqueueCatalogJob({ actorId: "other-local-actor", actorMode: "local", requestId: "other", input: { kind: "demo" } });
  const response = await jobStatus({ job, statusUrl: `/api/admin/catalog/jobs/${job.id}` });
  assert.equal(response.status, 404);
  assert.equal((await response.json()).job, undefined);
});

test("hosted job status belongs to its submitting administrator and hosted imports never invoke local providers", async () => {
  const authz = await load("household");
  const secret = "isolated-catalog-job-auth-secret-for-tests-341"; // gitleaks:allow -- synthetic signing key for disposable test sessions only.
  const ids = ["job-admin", "job-other-admin", "job-member"], at = new Date().toISOString();
  for (const id of ids) {
    db.prepare("INSERT INTO user(id,name,email,emailVerified,createdAt,updatedAt) VALUES(?,?,?,?,?,?)").run(id, id, `${id}@example.test`, 1, at, at);
    db.prepare("INSERT INTO session(id,userId,token,expiresAt,createdAt,updatedAt) VALUES(?,?,?,?,?,?)").run(`${id}-session`, id, `${id}-token`, new Date(Date.now() + 86_400_000).toISOString(), at, at);
  }
  const settings = { DB: env.DB, RAG_CHEF_HOSTED: "1", BETTER_AUTH_URL: "https://chef.test", BETTER_AUTH_SECRET: secret,
    GOOGLE_CLIENT_ID: "isolated-client", GOOGLE_CLIENT_SECRET: "isolated-secret", HOSTED_RECIPE_SOURCE_IDS: "wikibooks",
    PLATFORM_ADMIN_EMAILS: "job-admin@example.test,job-other-admin@example.test" };
  function hostedRequest(path, user, body) {
    const token = `${user}-token`, signature = createHmac("sha256", secret).update(token).digest("base64");
    return new Request(`https://chef.test${path}`, { headers: { origin: "https://chef.test", "content-type": "application/json",
      ...(user ? { cookie: `__Secure-better-auth.session_token=${encodeURIComponent(`${token}.${signature}`)}` } : {}) },
      ...(body !== undefined ? { method: "POST", body: JSON.stringify(body) } : {}) });
  }
  authz.configureHouseholdRuntime(settings);
  try {
    const imported = await importRoute.POST(hostedRequest("/api/admin/recipes/import", "job-admin", { recipes: [await draft()] }));
    assert.equal(imported.status, 202); const accepted = await imported.json();
    assert.equal((await jobStatus(accepted, hostedRequest(accepted.statusUrl, "job-admin"))).status, 200);
    assert.equal((await jobStatus(accepted, hostedRequest(accepted.statusUrl, "job-other-admin"))).status, 404);
    assert.equal((await jobStatus(accepted, hostedRequest(accepted.statusUrl, "job-member"))).status, 403);
    assert.equal((await jobStatus(accepted, hostedRequest(accepted.statusUrl))).status, 401);
    for (const body of [{}, { embeddingsOnly: true }]) assert.equal((await rawAdminRoute.POST(hostedRequest("/api/admin/catalog", "job-admin", body))).status, 403);
    assert.equal((await importRoute.POST(hostedRequest("/api/admin/recipes/import", "job-admin", { recipes: [await draft()], retryEmbeddingsOnly: true }))).status, 403);
    const { drainCatalogJobs } = await load("catalog-job-runner"); await drainCatalogJobs({ jobId: accepted.job.id });
    const finished = (await (await jobStatus(accepted, hostedRequest(accepted.statusUrl, "job-admin"))).json()).job;
    assert.equal(finished.status, "succeeded"); assert.equal(finished.result.results[0].embedding, "not_required");
    assert.equal(modelCalls, 0); assert.equal(db.prepare("SELECT count(*) AS n FROM kitchen_state").get().n, 0);
    authz.configureHouseholdRuntime({ ...settings, PLATFORM_ADMIN_EMAILS: "job-other-admin@example.test" });
    assert.equal((await jobStatus(accepted, hostedRequest(accepted.statusUrl, "job-admin"))).status, 403);
  } finally {
    authz.configureHouseholdRuntime(env);
    for (const id of ids) db.prepare("DELETE FROM user WHERE id=?").run(id);
  }
});

test("catalog normalization preserves procedural instructions and recognises only explicit method labels", async () => {
  await importOne(await draft(0));
  const original = (await store.listCatalogRecipes())[0].recipe;
  await store.upsertApprovedRecipeSource({ id: "method-fixture", name: "Synthetic methods", url: "https://example.invalid", licenseId: "CC0-1.0", permissionBasis: "Original synthetic test data", approvalStatus: "approved", approvedBy: "Test", allowDisplay: true, allowCache: true, allowIndexText: true, allowEmbed: true });
  const instructions = ["Boil water.", "Cook rice according to package instructions", "Drain and serve."];
  const procedure = { ...original, id: "procedure", title: "Procedure", instructions };
  await store.upsertCatalogRecipe({ sourceId: "method-fixture", recipe: procedure, contentHash: await embeddings.recipeEmbeddingContentHash(procedure), searchText: "Procedure" });
  assert.deepEqual((await store.listCatalogRecipes()).find(row => row.recipe.title === "Procedure").recipe.instructions, instructions);
  const methods = { ...original, id: "methods", title: "Methods", instructions: ["Stovetop instructions:", "Simmer for 10 minutes.", "Oven directions:", "Bake for 20 minutes."] };
  await store.upsertCatalogRecipe({ sourceId: "method-fixture", recipe: methods, contentHash: await embeddings.recipeEmbeddingContentHash(methods), searchText: "Methods" });
  assert.deepEqual((await store.listCatalogRecipes()).find(row => row.recipe.title === "Methods").recipe.instructions, ["Stovetop", "Simmer for 10 minutes.", "Oven", "Bake for 20 minutes."]);
});

test("reviewed source notes round-trip separately from directions and ground timing metadata without weakening source checks", async () => {
  const original = await draft(0, { sourceNotes: ["Total time: 25 minutes."] });
  const result = await importOne(original);
  assert.equal(result.status, "saved");
  const saved = (await store.listCatalogRecipes())[0];
  assert.deepEqual(saved.recipe.sourceNotes, original.sourceNotes);
  assert.deepEqual(saved.recipe.instructions, original.instructions);
  assert.ok(saved.searchText.includes(original.sourceNotes[0]));
  const review = await metadataReview({ totalMinutes: 25 });
  review.metadata.provenance.totalMinutes = { basis: "source", evidence: original.sourceNotes[0] };
  assert.equal((await metadataRoute.POST(metadataRequest([review]))).status, 200);
  assert.equal((await store.listCatalogRecipes())[0].metadata.totalMinutes, 25);
  review.metadata.provenance.totalMinutes.evidence = "Total time: 2 minutes.";
  assert.equal((await metadataRoute.POST(metadataRequest([review]))).status, 400);
  const altered = { ...original, sourceNotes: ["Total time: 2 minutes."] };
  assert.equal((await importOne(altered)).status, "failed", "Changed source notes require a new explicit review hash");
  const oldHash = saved.contentHash;
  await importOne(await draft(0, { sourceNotes: ["Total time: 30 minutes."] }));
  const changed = (await store.listCatalogRecipes())[0];
  assert.notEqual(changed.contentHash, oldHash); assert.equal(changed.metadata, undefined);
});

test("full catalog reports unavailable storage instead of a starter fallback", async () => {
  const binding = env.DB;
  env.DB = { prepare() { throw new Error("storage unavailable"); } };
  try {
    assert.equal((await catalogRoute.GET()).status, 503);
  } finally { env.DB = binding; }
});

test("catalog browse and retrieval issue only reads and preserve catalog, kitchen and command receipts", async () => {
  await importOne(await draft());
  await kitchen.saveKitchenDocument(0, { schemaVersion: 2, pantry: [{ id: "rice", name: "rice", measure: "500 g" }], meals: {}, shoppingChecked: {}, migratedLegacy: true });
  const snapshot = () => Object.fromEntries(["recipes", "recipe_sources", "recipe_embeddings", "kitchen_state", "kitchen_command_receipt"].map(table => [table, db.prepare(`SELECT * FROM ${table}`).all()]));
  const before = snapshot(); sql.queries.length = 0;
  const catalog = await catalogRoute.GET(new Request("http://localhost:3000/api/recipes/catalog"));
  assert.equal(catalog.status, 200); assert.equal((await catalog.json()).recipes.length, 1);
  const found = await searchRoute.GET(new Request("http://localhost:3000/api/recipes?q=Test%20rice"));
  assert.equal(found.status, 200); assert.equal((await found.json()).recipes.length, 1);
  assert.ok(sql.queries.length > 0);
  assert.ok(sql.queries.every(({ sql }) => /^\s*SELECT\b/i.test(sql)), "retrieval never enqueues work, writes embeddings, or changes kitchen state");
  assert.deepEqual(snapshot(), before);
});

test("ten reviewed recipes round-trip through real SQL without changing kitchen state", async () => {
  db.exec(`INSERT INTO kitchen_state VALUES ('local-household', '{"untouched":true}', 7, 'today')`);
  const drafts = await Promise.all(Array.from({ length: 10 }, (_, index) => draft(index)));
  const response = await route.POST(req(drafts));
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.results.length, 10);
  assert.ok(result.results.every((row) => row.status === "saved" && row.embedding === "ready"));
  assert.equal(modelCalls, 10);
  const recipes = await store.listCatalogRecipes();
  assert.equal(recipes.length, 10);
  const saved = recipes.find((r) => r.recipe.title === "Test rice 0").recipe;
  assert.equal(saved.servings, 4);
  assert.deepEqual(saved.instructions, drafts[0].instructions);
  assert.equal(saved.source.licenseId, "CC-BY-SA-4.0");
  assert.ok(saved.source.attributionText.includes("formatting normalized"));
  assert.deepEqual({ ...db.prepare("SELECT state_json, revision FROM kitchen_state").get() }, { state_json: '{"untouched":true}', revision: 7 });
});

test("catalog reads preserve ingredients and step order beyond 100 recipes", async () => {
  for (let index = 0; index < 102; index++) {
    await importOne(await draft(index));
  }
  const recipes = await store.listCatalogRecipes();
  assert.equal(recipes.length, 102);
  const fullCatalog = await catalogRoute.GET();
  assert.equal(fullCatalog.status, 200);
  assert.equal((await fullCatalog.json()).recipes.length, 102);
  for (const item of recipes) {
    assert.deepEqual(item.recipe.ingredients, [{ name: "rice", measure: "1 ½ cups" }]);
    assert.deepEqual(item.recipe.instructions, ["Rinse rice. Use cold water. Drain.", "Cook rice until tender."]);
    assert.equal(item.recipe.servings, 4);
  }
  const result = await search.searchRecipeCatalog({ query: "Test rice 101" }, "nomic-embed-text");
  assert.equal(result.catalogCount, 102);
  assert.ok(result.recipes.some((recipe) => recipe.title === "Test rice 101"));
});

test("unchanged imports deduplicate, and changed drafts require renewed approval", async () => {
  const item = await draft();
  const first = await importOne(item);
  const same = await importOne(item);
  assert.equal(same.catalogId, first.catalogId);
  assert.equal(same.version, 1);
  assert.equal(same.contentChanged, false);
  assert.equal(modelCalls, 1);
  const changed = { ...item, instructions: ["Changed source instructions."] };
  assert.equal((await importOne(changed)).status, "failed");
  assert.equal(modelCalls, 1);
  const approved = await draft(0, { instructions: changed.instructions });
  const second = await importOne(approved);
  assert.equal(second.version, 2);
  assert.equal(modelCalls, 2);
  assert.equal(db.prepare("SELECT count(*) n FROM recipes").get().n, 1);
});

test("Ollama failure preserves recipes, and retry only embeds matching saved content", async () => {
  globalThis.fetch = async () => { throw new Error("offline"); };
  const value = await draft();
  const saved = await importOne(value);
  assert.equal(saved.status, "saved");
  assert.equal(saved.embedding, "pending");
  assert.equal((await store.listCatalogRecipes()).length, 1);
  globalThis.fetch = async () => { modelCalls++; return Response.json({ embeddings: [[1, 2, 3]] }); };
  let result = await (await route.POST(req([value], { retry: true }))).json();
  assert.equal(result.results[0].embedding, "ready");
  result = await (await route.POST(req([await draft(0, { servings: 8 })], { retry: true }))).json();
  assert.equal(result.results[0].status, "failed");
  assert.equal((await store.listCatalogRecipes())[0].recipe.servings, 4);
});

test("all ten imported titles remain findable with ordinary search when embeddings are missing", async () => {
  globalThis.fetch = async () => { throw new Error("offline"); };
  for (let i = 0; i < 10; i++) await importOne(await draft(i));
  for (let i = 0; i < 10; i++) {
    const result = await search.searchRecipeCatalog({ query: `Test rice ${i}` }, "nomic-embed-text");
    assert.equal(result.recipes[0].title, `Test rice ${i}`);
    assert.equal(result.method, "lexical_pantry");
  }
});

test("changed recipes never serve an old embedding while the replacement is pending", async () => {
  await importOne(await draft());
  assert.equal((await store.listStoredRecipeEmbeddings("nomic-embed-text")).length, 1);
  globalThis.fetch = async () => { throw new Error("offline"); };
  const changed = await importOne(await draft(0, { servings: 8 }));
  assert.equal(changed.embedding, "pending");
  assert.equal((await store.listStoredRecipeEmbeddings("nomic-embed-text")).length, 0);
  assert.equal((await search.searchRecipeCatalog({ query: "Test rice" }, "nomic-embed-text")).method, "lexical_pantry");
});

test("imports cannot accept measures that would break saved weekly plans", async () => {
  for (const measure of ["-2 g", "1/0 cup", "Infinity g", "x".repeat(161)]) {
    const result = await importOne(await draft(0, { ingredients: [{ name: "rice", measure }] }));
    assert.equal(result.status, "failed");
  }
  assert.equal((await store.listCatalogRecipes()).length, 0);
});

test("source metadata and servings survive planning snapshots and compatible shopping totals", async () => {
  await importOne(await draft());
  const recipe = (await store.listCatalogRecipes())[0].recipe;
  const meal = state.createPlannedMeal("2026-10-20", recipe);
  const value = { schemaVersion: 2, pantry: [], meals: { "2026-10-20": meal }, shoppingChecked: {}, migratedLegacy: true };
  kitchen.validateKitchenWrite({ revision: 0, state: value });
  await kitchen.saveKitchenDocument(0, value);
  const restored = (await kitchen.getKitchenDocument()).state;
  assert.equal(restored.meals["2026-10-20"].recipe.source.licenseId, "CC-BY-SA-4.0");
  assert.equal(restored.meals["2026-10-20"].baseServings, 4);
  assert.equal(quantities.buildShoppingList(Object.values(restored.meals), [])[0].measure, "360 ml");
});

test("normalized planning copies persist independently and reject malformed snapshots", async () => {
  await importOne(await draft(0, { ingredients: [{ name: "1 cup (240 ml) milk", measure: "" }] }));
  const recipe = (await store.listCatalogRecipes())[0].recipe;
  const meal = state.createPlannedMeal("2026-10-20", recipe);
  const value = { schemaVersion: 2, pantry: [], meals: { [meal.date]: meal }, shoppingChecked: {}, migratedLegacy: true };
  kitchen.validateKitchenWrite({ revision: 0, state: value });
  await kitchen.saveKitchenDocument(0, value);
  const restored = (await kitchen.getKitchenDocument()).state.meals[meal.date];
  assert.deepEqual(restored.planningIngredients, [{ name: "milk", measure: "240 ml" }]);
  assert.deepEqual(restored.recipe.ingredients, recipe.ingredients);
  assert.equal(restored.recipe.source.licenseId, "CC-BY-SA-4.0");
  assert.equal(quantities.buildShoppingList([restored], [])[0].measure, "240 ml");
  for (const planningIngredients of [[], [{ name: "milk", measure: "-2 g" }], [{ name: "milk", measure: "240 ml", invented: true }]]) {
    const invalid = structuredClone(value);
    invalid.meals[meal.date].planningIngredients = planningIngredients;
    assert.throws(() => kitchen.validateKitchenWrite({ revision: 0, state: invalid }));
  }
});

test("invalid, unreviewed and duplicate items fail individually; source permissions cannot be supplied", async () => {
  const good = await draft();
  const response = await route.POST(req([good, good, { ...good, sourceUrl: "http://127.0.0.1/" }, { ...good, reviewed: false }, { ...good, allowEmbed: true }]));
  const rows = (await response.json()).results;
  assert.equal(rows[0].status, "saved");
  assert.ok(rows.slice(1).every((row) => row.status === "failed"));
  assert.equal(db.prepare("SELECT count(*) n FROM recipes").get().n, 1);
});

test("suspended/restricted sources cannot be reactivated by the importer", async () => {
  await importOne(await draft());
  db.exec("UPDATE recipe_sources SET approval_status='suspended'");
  assert.equal((await route.POST(req([await draft(1)]))).status, 403);
  db.exec("UPDATE recipe_sources SET approval_status='approved', allow_embed=0");
  assert.equal((await route.POST(req([await draft(1)]))).status, 403);
});

test("cross-origin writes, remote unconfigured admin and oversized batches are rejected", async () => {
  const value = await draft();
  for (const headers of [{ origin: "https://evil.example" }, { origin: "null" }, { "sec-fetch-site": "cross-site" }]) {
    assert.equal((await route.POST(req([value], { headers }))).status, 403);
  }
  assert.equal((await route.POST(req([value], { url: "https://example.com/api/admin/recipes/import" }))).status, 503);
  process.env.CATALOG_ADMIN_TOKEN = "test-token";
  assert.equal((await route.POST(req([value], { url: "https://example.com/api/admin/recipes/import" }))).status, 401);
  assert.equal((await route.POST(req(Array(21).fill(value)))).status, 400);
  assert.equal((await route.POST(new Request("http://localhost/api/admin/recipes/import", { method: "POST", headers: { "content-type": "application/json" }, body: "x".repeat(1_000_001) }))).status, 413);
});

function chefRequest(overrides = {}) {
  return new Request("http://localhost:3000/api/chef", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query: "Test rice", pantry: ["rice"], provider: "ollama", ...overrides }) });
}

test("catalog hashes and Chef planning use matching personal amounts without altering source answers", async () => {
  const sourceDraft = await draft(0);
  const imported = await importOne(sourceDraft);
  const stored = (await store.listCatalogRecipes())[0];
  const catalog = await (await catalogRoute.GET()).json();
  assert.equal(catalog.contentHashesByRecipeId[imported.catalogId], stored.contentHash);
  const personal = { contentHash: stored.contentHash, referenceServings: 4, amounts: [{ ingredientIndex: 0, originalName: "rice", measure: "300 g" }] };
  const value = { schemaVersion: 2, pantry: [{ id: "rice-stock", name: "rice", measure: "200 g" }], meals: {}, shoppingChecked: {}, migratedLegacy: true, personalRecipeAmounts: { [imported.catalogId]: personal } };
  db.prepare("INSERT OR REPLACE INTO kitchen_state VALUES (?, ?, ?, ?)").run("local-household", JSON.stringify(value), 5, "2026-11-01T12:00:00Z");
  const context = { kitchenRevision: 5, recipeId: imported.catalogId, purpose: "planning", targetDate: "2026-11-01", today: "2026-11-01", servings: 2 };
  const before = modelCalls;
  const planned = await (await chefRoute.POST(chefRequest({ query: "How much rice do I need?", context }))).json();
  assert.equal(planned.answerStatus, "answered");
  assert.equal(planned.planningFacts[0].measure, "150 g");
  assert.equal(planned.planningFacts[0].basis, "personal_scaled");
  const original = await (await chefRoute.POST(chefRequest({ query: "How much rice does the original recipe use?", context }))).json();
  assert.match(original.answer, /1 ½ cups/); assert.doesNotMatch(original.answer, /150|300/);
  assert.equal(original.planningFacts, undefined); assert.equal(modelCalls, before);
  const found = await search.searchRecipeCatalog({ recipeId: imported.catalogId, stockContext: { pantry: value.pantry, meals: [], targetDate: context.targetDate, today: context.today, servings: 2, personalRecipeAmounts: value.personalRecipeAmounts } }, "test-embed");
  assert.equal(found.ranked[0].readiness.coveredCount, 1);
  assert.equal(found.ranked[0].readiness.personalAmountsApplied, true);
  assert.equal(found.ranked[0].readiness.reviewCount, 0);
  const sourceContexts = []; mockChef(sourceContexts);
  await chefRoute.POST(chefRequest({ query: "What does the source recipe say to do with rice?", context }));
  assert.ok(sourceContexts.length);
  assert.equal(sourceContexts[0].savedDinnerAmounts, undefined, "personal calculations never enter source-only model context");
  const planningContexts = []; mockChef(planningContexts);
  await chefRoute.POST(chefRequest({ query: "How should I cook this rice?", context }));
  assert.ok(planningContexts.length);
  assert.equal(planningContexts[0].savedDinnerAmounts[0].basis, "personal_scaled");
  assert.equal(planningContexts[0].savedDinnerAmounts[0].measure, "150 g");
  const changed = await draft(0, { instructions: ["Boil the rice until tender."] });
  await importOne(changed);
  const stale = await (await chefRoute.POST(chefRequest({ query: "How much rice do I need?", context }))).json();
  assert.equal(stale.planningFacts[0].basis, "source_scaled");
  assert.notEqual(stale.planningFacts[0].measure, "150 g");
  assert.deepEqual((await kitchen.getKitchenDocument()).state.personalRecipeAmounts, value.personalRecipeAmounts);
});
function assertChefEvidence(record, recipe) {
  assert.equal(Object.hasOwn(record, "ingredients"), false);
  assert.equal(Object.hasOwn(record, "instructions"), false);
  assert.equal(record.title, recipe.title);
  assert.equal(record.servings, recipe.servings ?? null);
  assert.equal(record.sourceName, recipe.source.name);
  assert.deepEqual(record.evidence, [
    ...recipe.ingredients.map((ingredient, index) => ({ evidenceId: `I${index + 1}`, text: [ingredient.measure, ingredient.name].filter(Boolean).join(" ") })),
    ...recipe.instructions.map((text, index) => ({ evidenceId: `S${index + 1}`, text })),
  ]);
}
function mockChef(contexts, transform = (answer) => answer, prompts = []) {
  let lastFacts = [];
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    if (body.messages?.[1]?.content?.startsWith('{"task":"verify_recipe_answer"')) {
      const verification = JSON.parse(body.messages[1].content);
      return Response.json({ message: { content: JSON.stringify({ sentences: verification.sentences.map((claim) => ({ id: claim.id, verdict: "supported", supportRefs: (lastFacts.length ? lastFacts : [{ evidenceId: verification.evidence[0].evidenceId }]).map((fact) => verification.evidence.find((item) => item.evidenceId === fact.evidenceId)?.ref ?? verification.evidence[0].ref) })) }) } });
    }
    if (String(url).endsWith("/api/embed")) {
      assert.match(body.input[0], /^search_query:/);
      assert.equal(body.truncate, false);
      return Response.json({ embeddings: [[1, 2, 3]] });
    }
    const prompt = body.messages[1].content;
    assert.equal(body.options.num_ctx, 16384);
    assert.equal(body.options.num_predict, 1600);
    assert.equal(body.format.properties.citations, undefined);
    assert.deepEqual(body.format.properties.recommendations.items.required, ["recipeId", "reason"]);
    assert.match(body.messages[0].content, /Required JSON schema:/);
    assert.match(prompt, /at most two short sentences|two to four short actions or sentences|up to five short sentences \(140 words\)/);
    assert.match(prompt, /complete original ingredients.*complete original directions/);
    prompts.push(prompt);
    const context = JSON.parse(prompt.slice(prompt.indexOf("\n\n") + 2));
    contexts.push(context);
    const recipe = context.retrievedRecipes[0];
    const generated = transform({ answer: "This recipe matches your request.", sourceFacts: [], chefChanges: [], warnings: [], recommendations: [{ recipeId: recipe.recipeId, reason: "Matches your request" }] });
    lastFacts = generated.sourceFacts;
    return Response.json({ message: { content: JSON.stringify(generated) } });
  };
}

test("Chef searches all 102 approved recipes rather than a client shortlist and preserves complete source records", async () => {
  for (let offset = 0; offset < 102; offset += 20) {
    const drafts = await Promise.all(Array.from({ length: Math.min(20, 102 - offset) }, (_, i) => draft(offset + i, { instructions: Array.from({ length: 25 }, (_, step) => `Instruction ${step + 1}: cook carefully.`) })));
    assert.equal((await route.POST(req(drafts))).status, 200);
  }
  const catalog = await store.listCatalogRecipes(1000);
  const expected = catalog.find((item) => item.recipe.title === "Test rice 101").recipe;
  const contexts = []; mockChef(contexts);
  const response = await chefRoute.POST(chefRequest({ query: expected.title, candidates: [catalog.find((item) => item.recipe.title === "Test rice 0").recipe] }));
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.retrieval.catalogCount, 102);
  assert.equal(result.generation, "ai");
  assert.equal(result.recommendations[0].recipeId, expected.id);
  assert.deepEqual(result.recipes.find((recipe) => recipe.id === expected.id), expected);
  assert.equal(result.citations[0].sourceUrl, expected.sourceUrl);
  assert.match(result.recipes[0].source.licenseUrl, /creativecommons/);
  assert.equal(contexts[0].retrievedRecipes.length, 1);
  assertChefEvidence(contexts[0].retrievedRecipes[0], expected);
  assert.equal(contexts[0].retrievedRecipes[0].recipeId, "R1");
  assert.equal(contexts[0].retrievedRecipes[0].sourceUrl, undefined);
  assert.deepEqual(result.recommendations[0].pantryMatch, ["rice"]);
  assert.ok(Object.values(result.timings).every((value) => Number.isInteger(value) && value >= 0));
  const before = JSON.stringify(db.prepare("SELECT * FROM recipes ORDER BY id").all());
  db.exec("UPDATE recipe_embeddings SET kind = 'old-format'");
  globalThis.fetch = async (_url, options) => Response.json({ embeddings: JSON.parse(options.body).input.map(() => [1, 2, 3]) });
  const refreshed = await (await adminRoute.POST(new Request("http://localhost:3000/api/admin/catalog", { method: "POST", body: JSON.stringify({ embeddingsOnly: true }) }))).json();
  assert.equal(refreshed.embeddings.completedCount, 102);
  assert.equal(refreshed.catalog.embeddingCount, 102);
  assert.equal(JSON.stringify(db.prepare("SELECT * FROM recipes ORDER BY id").all()), before);
});

test("a 25-step Chef context keeps all quantities, source evidence and metadata with less serialized input", async (t) => {
  await importOne(await draft(0, {
    ingredients: [{ name: "rice", measure: "1 ½ cups" }, { name: "water", measure: "500 ml" }, { name: "fresh coriander", measure: "" }],
    instructions: Array.from({ length: 25 }, (_, index) => `Instruction ${index + 1}: stir the rice gently, keeping the original source direction intact.`),
  }));
  const review = await metadataReview();
  assert.equal((await metadataRoute.POST(metadataRequest([review]))).status, 200);
  const before = (await store.listCatalogRecipes())[0];
  const contexts = [];
  mockChef(contexts, (answer) => ({ ...answer, sourceFacts: [{ recipeId: "R1", evidenceId: "I1" }, { recipeId: "R1", evidenceId: "S25" }] }));
  const result = await (await chefRoute.POST(chefRequest({ query: before.recipe.title, pantry: [{ name: "rice", quantity: "100 g" }], profile: { diet: "Vegan", dislikes: ["onion"], equipment: ["Stovetop"] } }))).json();
  assert.equal(result.generation, "ai");
  const context = contexts[0];
  assertChefEvidence(context.retrievedRecipes[0], before.recipe);
  assert.deepEqual(context.retrievedRecipes[0].reviewedMetadata, before.metadata);
  assert.deepEqual(context.pantry, [{ name: "rice", quantity: "100 g" }]);
  assert.deepEqual(context.profile, chefSchema.parseChefRequest({ query: before.recipe.title, profile: { diet: "Vegan", dislikes: ["onion"], equipment: ["Stovetop"] } }).profile);
  assert.deepEqual(result.sourceFacts.map((item) => item.fact), ["1 ½ cups rice", before.recipe.instructions[24]]);
  assert.deepEqual(result.recipes, [before.recipe]);
  assert.deepEqual((await store.listCatalogRecipes())[0], before);

  // The prior context supplied both source arrays in addition to this same evidence.
  const legacy = { ...context, retrievedRecipes: context.retrievedRecipes.map((record) => ({ ...record, ingredients: before.recipe.ingredients, instructions: before.recipe.instructions })) };
  const oldBytes = Buffer.byteLength(JSON.stringify(legacy));
  const newBytes = Buffer.byteLength(JSON.stringify(context));
  assert.ok(newBytes < oldBytes, "Complete evidence must use less input than the duplicated source representation");
  t.diagnostic(`25-step serialized JSON context: ${oldBytes} -> ${newBytes} UTF-8 bytes (${((oldBytes - newBytes) / oldBytes * 100).toFixed(1)}% smaller); includes unchanged reviewed metadata and profile.`);
});

test("allergy exclusions apply before top-K selection and generation context", async () => {
  await route.POST(req([await draft(0, { title: "Peanut noodles", ingredients: [{ name: "peanuts", measure: "1 cup" }] }), await draft(1, { title: "Rice bowl" })]));
  const contexts = []; mockChef(contexts);
  const blocked = await (await chefRoute.POST(chefRequest({ query: "Peanut noodles", profile: { allergies: ["peanut"] } }))).json();
  assert.equal(contexts.length, 0, "An excluded named dish cannot trigger unrelated alternatives or generation");
  assert.deepEqual(blocked.recommendations, []);
  assert.ok(blocked.warnings.some((warning) => warning.includes("conflicts with your requirements")));
  const result = await (await chefRoute.POST(chefRequest({ query: "Suggest dinner", profile: { allergies: ["peanut"] } }))).json();
  assert.equal(result.retrieval.allergyExcludedCount, 1);
  assert.equal(result.retrieval.constraintExcludedCount, 1);
  assert.ok(result.recipes.every((recipe) => recipe.title !== "Peanut noodles"));
  assert.ok(contexts[0].retrievedRecipes.every((recipe) => recipe.title !== "Peanut noodles"));
  assert.ok(result.warnings.some((warning) => warning.includes("cross-contact")));
});

test("all 100 persisted allergies reach Chef retrieval and generation without dropping the last exclusion", async () => {
  await route.POST(req([await draft(0, { title: "Peanut noodles", ingredients: [{ name: "peanuts", measure: "1 cup" }] }), await draft(1, { title: "Rice bowl" })]));
  const allergies = [...Array.from({ length: 98 }, (_, index) => `excluded food ${index}`), "x".repeat(120), "peanut"];
  const cookingProfile = { version: 1, allergies, diet: "No restriction", dislikes: [], skillLevel: "Confident beginner", budget: "Medium", equipment: ["Oven", "Stovetop"] };
  const saved = await kitchen.saveKitchenDocument(0, { schemaVersion: 2, pantry: [], meals: {}, shoppingChecked: {}, migratedLegacy: true, cookingProfile });
  const contexts = []; mockChef(contexts);
  const result = await (await chefRoute.POST(chefRequest({ query: "Suggest dinner", profile: saved.state.cookingProfile, context: { kitchenRevision: saved.revision } }))).json();
  assert.equal(result.retrieval.allergyExcludedCount, 1);
  assert.ok(result.recipes.every(recipe => recipe.title !== "Peanut noodles"));
  assert.deepEqual(contexts[0].profile.allergies, allergies);
  assert.ok(contexts[0].retrievedRecipes.every(recipe => recipe.title !== "Peanut noodles"));
  const calls = contexts.length;
  const rejected = await chefRoute.POST(chefRequest({ query: "Suggest dinner", profile: { allergies: [...allergies, "milk"] } }));
  assert.equal(rejected.status, 400);
  assert.equal(contexts.length, calls, "An oversized exclusion list must not trigger generation with a partial profile");
});

test("diet constraints filter before generation and fallback, allow labeled unknowns, and retain amount context", async () => {
  await route.POST(req([await draft(0, { title: "Chicken rice", ingredients: [{ name: "chicken stock", measure: "1 cup" }] }), await draft(1, { title: "Rice bowl" })]));
  const contexts = []; mockChef(contexts);
  const result = await (await chefRoute.POST(chefRequest({ query: "Suggest dinner", profile: { diet: "Vegetarian" }, pantry: [{ name: "rice", quantity: "0 g" }, { name: "chicken stock", quantity: 0 }] }))).json();
  assert.equal(result.recipes.length, 1);
  assert.equal(result.recipes[0].title, "Rice bowl");
  assert.deepEqual(result.recommendations[0].pantryMatch, []);
  assert.equal(contexts[0].pantry[0].quantity, "0 g");
  assert.ok(result.warnings.some((x) => x.includes("Diet suitability is not verified")));
  globalThis.fetch = async () => { throw new Error("offline"); };
  const fallback = await (await chefRoute.POST(chefRequest({ query: "Suggest dinner", profile: { diet: "Vegetarian" } }))).json();
  assert.equal(fallback.generation, "catalog_fallback");
  assert.equal(fallback.recipes.length, 1); assert.equal(fallback.recipes[0].title, "Rice bowl");
});

test("compact recipe references hydrate facts, changes, citations and pantry data without changing source recipes", async () => {
  await importOne(await draft());
  const before = (await store.listCatalogRecipes())[0].recipe;
  const contexts = [];
  mockChef(contexts, (answer) => ({ ...answer, answer: "Try Test rice 0 (R1).", sourceFacts: [{ recipeId: "R1", evidenceId: "I1" }, { recipeId: "R1", evidenceId: "S2" }], chefChanges: [{ recipeId: "R1", change: "Use vegetable stock instead of water.", reason: "A proposed savory adaptation, not part of the source." }] }));
  const result = await (await chefRoute.POST(chefRequest({ query: "Could I use stock instead of water in Test rice 0?" }))).json();
  assert.equal(result.generation, "ai");
  assert.equal(result.answer, "Suggested changes are below. These are proposals; the original recipe is unchanged.");
  assert.equal(result.sourceFacts[0].recipeId, before.id);
  assert.equal(result.sourceFacts[0].evidenceId, "I1");
  assert.equal(result.sourceFacts[0].fact, "1 ½ cups rice");
  assert.equal(result.sourceFacts[1].fact, before.instructions[1]);
  assertChefEvidence(contexts[0].retrievedRecipes[0], before);
  assert.deepEqual(contexts[0].retrievedRecipes[0].evidence[0], { evidenceId: "I1", text: "1 ½ cups rice" });
  assert.equal(result.chefChanges[0].recipeId, before.id);
  assert.deepEqual(result.citations, [{ recipeId: before.id, title: before.title, sourceName: before.source.name, sourceUrl: before.sourceUrl }]);
  assert.deepEqual(result.recommendations[0].missingIngredients, []);
  assert.deepEqual(result.recipes[0], before);
  assert.deepEqual((await store.listCatalogRecipes())[0].recipe, before);
});

test("invalid or oversized model output safely falls back instead of leaking invented references or model-owned metadata", async () => {
  await importOne(await draft());
  for (const mutate of [
    (a) => ({ ...a, recommendations: [{ recipeId: "R8", reason: "Not in this request" }] }),
    (a) => ({ ...a, recommendations: [{ recipeId: "https://wrong.example", reason: "Fake" }] }),
    (a) => ({ ...a, sourceFacts: [{ recipeId: "R8", evidenceId: "I1" }] }),
    (a) => ({ ...a, sourceFacts: [{ recipeId: "R1", evidenceId: "S999" }] }),
    (a) => ({ ...a, sourceFacts: [{ recipeId: "R1", fact: "Invented 99 g protein." }] }),
    (a) => ({ ...a, citations: [{ sourceUrl: "https://wrong.example" }] }),
    (a) => ({ ...a, recommendations: [{ recipeId: "R1", reason: "Fine", pantryMatch: ["invented"] }] }),
    (a) => ({ ...a, recommendations: [{ recipeId: "R1", reason: "Fine", matchReason: "Invented model-owned match explanation" }] }),
    (a) => ({ ...a, answer: "x".repeat(641) }),
    (a) => ({ ...a, sourceFacts: Array.from({ length: 4 }, () => ({ recipeId: "R1", evidenceId: "I1" })) }),
  ]) {
    mockChef([], mutate);
    const result = await (await chefRoute.POST(chefRequest())).json();
    assert.equal(result.generation, "catalog_fallback");
    assert.deepEqual(result.chefChanges, []);
    assert.ok(result.citations.every((citation) => citation.sourceUrl.startsWith("https://en.wikibooks.org/")));
  }
});

test("unrelated requests abstain even with complete pantry coverage, and broad requests still browse", async () => {
  await route.POST(req([await draft()]));
  const calls = [];
  globalThis.fetch = async url => { calls.push(String(url)); throw new Error("offline"); };
  for (const query of ["qwerty flibbertigibbet", "lobster thermidor", "quantum spaceship repair"]) {
    const result = await (await chefRoute.POST(chefRequest({ query, pantry: ["rice"] }))).json();
    assert.equal(result.outcome, "no_match", query); assert.deepEqual(result.recommendations, []); assert.deepEqual(result.recipes, []);
  }
  assert.ok(calls.every(url => url.endsWith("/api/embed")), "Unrelated requests abstain before model generation");
  const broad = await (await chefRoute.POST(chefRequest({ query: "What can I make with my ingredients?" }))).json();
  assert.equal(broad.outcome, "matches"); assert.equal(broad.recipes.length, 1);
});

test("missing compound dishes abstain before generation even when their shared ingredient fills the pantry", async () => {
  await route.POST(req([
    await draft(0, { title: "Beef Stew", ingredients: [{ name: "beef", measure: "200 g" }, { name: "onion", measure: "1" }] }),
    await draft(1, { title: "Beef Fajitas", ingredients: [{ name: "beef", measure: "200 g" }] }),
  ]));
  const calls = [];
  globalThis.fetch = async (url) => { calls.push(String(url)); throw new Error("offline"); };
  const response = await chefRoute.POST(chefRequest({ query: "Beef Wellington", pantry: ["beef", "onion"] }));
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.outcome, "no_match");
  assert.deepEqual(result.recipes, []);
  assert.deepEqual(result.recommendations, []);
  assert.ok(calls.every((url) => url.endsWith("/api/embed")), "No generation provider is called for a terminal no-match");
  const searchResult = await (await searchRoute.GET(new Request("http://localhost/api/recipes?q=Beef%20Wellington&pantry=beef,onion"))).json();
  assert.equal(searchResult.outcome, "no_match");
  assert.deepEqual(searchResult.recipes, []);
  assert.deepEqual(searchResult.matchReasonsByRecipeId, {});
  const broad = await (await searchRoute.GET(new Request("http://localhost/api/recipes?q=beef%20dinner"))).json();
  assert.equal(broad.outcome, "matches");
  assert.equal(broad.recipes.length, 2);
});

test("the public search and Chef share a focused shortlist and prune incomplete secondary matches", async () => {
  await route.POST(req([
    await draft(0, { title: "Creamy Mushroom Pasta", ingredients: [{ name: "pasta", measure: "200 g" }, { name: "mushrooms", measure: "100 g" }, { name: "cream", measure: "100 ml" }] }),
    await draft(1, { title: "Cheese Pasta", ingredients: [{ name: "pasta", measure: "200 g" }, { name: "cheese", measure: "100 g" }] }),
    await draft(2, { title: "Mushroom Soup", ingredients: [{ name: "mushrooms", measure: "100 g" }, { name: "water", measure: "100 ml" }] }),
  ]));
  const contexts = []; mockChef(contexts);
  for (const query of ["Creamy Mushroom Pasta", "pasta with mushrooms"]) {
    const found = await (await searchRoute.GET(new Request(`http://localhost/api/recipes?q=${encodeURIComponent(query)}`))).json();
    assert.deepEqual(found.recipes.map((recipe) => recipe.title), ["Creamy Mushroom Pasta"]);
    const answer = await (await chefRoute.POST(chefRequest({ query, pantry: ["pasta", "cheese"] }))).json();
    assert.deepEqual(answer.recipes.map((recipe) => recipe.title), ["Creamy Mushroom Pasta"]);
    assert.equal(answer.recommendations[0].matchReason, found.matchReasonsByRecipeId[answer.recipes[0].id]);
    assert.equal(answer.recommendations[0].matchReason, query === "Creamy Mushroom Pasta" ? "Matches the recipe you named." : "Matches your search words: pasta, mushroom.");
    assert.equal(answer.recommendations[0].reason, answer.recommendations[0].matchReason, "Discovery explanations are server-owned");
    assert.deepEqual(contexts.at(-1).retrievedRecipes.map((recipe) => recipe.title), ["Creamy Mushroom Pasta"]);
  }
});

test("match explanations survive provider failure and invalid evidence while diet unknowns remain explicit", async () => {
  await importOne(await draft());
  const query = "Test rice 0";
  const results = [];
  for (const failure of ["none", "offline", "invalid_evidence"]) {
    mockChef([], (answer) => failure === "invalid_evidence" ? { ...answer, sourceFacts: [{ recipeId: "R1", evidenceId: "S999" }] } : answer);
    if (failure === "offline") globalThis.fetch = async () => { throw new Error("offline"); };
    const result = await (await chefRoute.POST(chefRequest({ query, profile: { diet: "Vegetarian" } }))).json();
    assert.equal(result.generation, failure === "none" ? "ai" : "catalog_fallback");
    assert.equal(result.recommendations[0].matchReason, "Matches the recipe you named.");
    if (failure !== "none") assert.equal(result.recommendations[0].reason, result.recommendations[0].matchReason);
    assert.ok(result.warnings.some((warning) => warning.includes("Diet suitability is not verified")));
    results.push(result.recipes);
  }
  assert.deepEqual(results[0], results[1]);
  assert.deepEqual(results[0], results[2]);
});

test("unknown questions may return no recommendations without manufacturing a recipe card", async () => {
  await route.POST(req([await draft()]));
  const contexts = []; mockChef(contexts);
  const result = await (await chefRoute.POST(chefRequest({ query: "For Test rice 0, how much protein is there?" }))).json();
  assert.equal(result.generation, "catalog_fallback"); assert.deepEqual(result.recommendations, []); assert.equal(contexts.length, 0);
  assert.equal(result.answerStatus, "unsupported");
  assert.equal(result.citations.length, 1, "Keep the original source available without adding a recommendation");
});

test("adaptation recognition includes scaling and explicit reductions without expanding source permissions", () => {
  for (const query of ["Make Test rice vegan", "Scale Test rice for 8 people", "For Test rice, halve the salt", "Double Test rice"]) assert.equal(search.recipeQueryIntent(query, true).mode, "adaptation", query);
  assert.equal(search.recipeQueryIntent("Recommend rice").mode, "recommendation");
  assert.equal(search.recipeQueryIntent("Dinner without tomatoes").mode, "recommendation");
  assert.equal(search.recipeQueryIntent("Make a vegan dinner").mode, "recommendation");
});

test("natural-language ingredient exclusions apply to retrieval, provider context and fallback without changing saved preferences", async () => {
  await route.POST(req([
    await draft(0, { title: "Cheese Pasta", ingredients: [{ name: "penne", measure: "200 g" }, { name: "mozzarella", measure: "100 g" }] }),
    await draft(1, { title: "Tomato Rice", ingredients: [{ name: "chopped tomatoes", measure: "2" }, { name: "rice", measure: "100 g" }] }),
    await draft(2, { title: "Garlic Rice", ingredients: [{ name: "rice", measure: "200 g" }, { name: "garlic", measure: "1 clove" }] }),
  ]));
  const before = JSON.stringify((await store.listCatalogRecipes()).map((row) => row.recipe));
  for (const [query, forbidden] of [["Dinner but no pasta", ["Cheese Pasta"]], ["Rice without tomatoes", ["Tomato Rice"]]]) {
    const contexts = []; mockChef(contexts);
    const response = await chefRoute.POST(chefRequest({ query }));
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.equal(result.generation, "ai");
    assert.ok(result.recipes.length > 0);
    assert.ok(result.recipes.every((recipe) => !forbidden.includes(recipe.title)));
    assert.ok(contexts[0].retrievedRecipes.every((recipe) => !forbidden.includes(recipe.title)));
    assert.equal(contexts[0].adaptationRequested, false);
    assert.ok(contexts[0].requestIntent.excludedIngredients.length > 0);
    const searchResult = await (await searchRoute.GET(new Request(`http://localhost/api/recipes?q=${encodeURIComponent(query)}`))).json();
    assert.ok(searchResult.recipes.length > 0);
    assert.ok(searchResult.recipes.every((recipe) => !forbidden.includes(recipe.title)));
    globalThis.fetch = async () => { throw new Error("offline"); };
    const fallback = await (await chefRoute.POST(chefRequest({ query }))).json();
    assert.equal(fallback.generation, "catalog_fallback");
    assert.ok(fallback.recipes.length > 0);
    assert.ok(fallback.recipes.every((recipe) => !forbidden.includes(recipe.title)));
  }
  assert.equal(JSON.stringify((await store.listCatalogRecipes()).map((row) => row.recipe)), before);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM kitchen_state").get().n, 0);
});

test("dietary wording and equipment requests filter search, Chef context and provider fallback consistently", async () => {
  await route.POST(req([
    await draft(0, { title: "Stovetop Rice", ingredients: [{ name: "rice", measure: "200 g" }], instructions: ["Simmer the rice on the stovetop until tender."] }),
    await draft(1, { title: "Baked Rice", ingredients: [{ name: "rice", measure: "200 g" }, { name: "milk", measure: "200 ml" }], instructions: ["Bake the rice and milk in the oven until cooked."] }),
    await draft(2, { title: "Unknown Rice", ingredients: [{ name: "rice", measure: "200 g" }] }),
    await draft(3, { title: "Cheese Pasta", ingredients: [{ name: "pasta", measure: "200 g" }, { name: "mozzarella", measure: "100 g" }] }),
    await draft(4, { title: "Chicken Rice", ingredients: [{ name: "rice", measure: "200 g" }, { name: "chicken stock", measure: "500 ml" }] }),
  ]));
  const template = await metadataReview();
  const sources = await store.listCatalogRecipes();
  const reviews = sources.filter((item) => ["Stovetop Rice", "Baked Rice"].includes(item.recipe.title)).map((item) => ({
    ...template, recipeId: item.recipe.id, metadata: { ...template.metadata, sourceContentHash: item.contentHash,
      diets: { vegan: "unknown", vegetarian: "unknown", gluten_free: "unknown", low_carb: "unknown" },
      equipment: [item.recipe.title === "Baked Rice" ? "Oven" : "Stovetop"],
    },
  }));
  assert.equal((await metadataRoute.POST(metadataRequest(reviews))).status, 200);
  const before = await store.listCatalogRecipes();
  for (const offline of [false, true]) {
    for (const [query, forbidden] of [
      ["Meatless dinner", ["Chicken Rice"]], ["Meat-free dinner", ["Chicken Rice"]],
      ["Dairy free dinner", ["Baked Rice", "Cheese Pasta"]], ["Dairy-free rice", ["Baked Rice", "Cheese Pasta"]],
      ["Dinner without an oven", ["Baked Rice", "Unknown Rice", "Cheese Pasta", "Chicken Rice"]],
      ["Rice, I don't have an oven", ["Baked Rice", "Unknown Rice", "Cheese Pasta", "Chicken Rice"]],
    ]) {
      const contexts = []; mockChef(contexts);
      if (offline) globalThis.fetch = async () => { throw new Error("offline"); };
      const found = await (await searchRoute.GET(new Request(`http://localhost/api/recipes?q=${encodeURIComponent(query)}&equipment=Oven&equipment=Stovetop`))).json();
      const result = await (await chefRoute.POST(chefRequest({ query, profile: { equipment: ["Oven", "Stovetop"] } }))).json();
      assert.equal(found.outcome, "matches", query);
      assert.equal(result.generation, offline ? "catalog_fallback" : "ai", query);
      assert.ok(result.recipes.length > 0, query);
      assert.deepEqual(result.recipes.map((recipe) => recipe.id).sort(), found.recipes.map((recipe) => recipe.id).sort(), query);
      assert.ok(result.recipes.every((recipe) => !forbidden.includes(recipe.title)), query);
      if (!offline) {
        assert.ok(contexts[0].retrievedRecipes.every((recipe) => !forbidden.includes(recipe.title)), query);
        assert.deepEqual(contexts[0].profile.equipment, ["Oven", "Stovetop"]);
      }
      if (/dairy/i.test(query)) {
        assert.match(found.meta.retrieval.warning, /Diet not verified: dairy free/);
        assert.ok(result.warnings.some((warning) => warning.includes("Diet not verified: dairy free")));
        if (offline && /rice/i.test(query)) assert.match(found.meta.retrieval.warning, /Meaning-based search is unavailable/);
      }
      if (/oven/i.test(query)) assert.deepEqual(result.recipes.map((recipe) => recipe.title), ["Stovetop Rice"]);
    }
  }
  const contexts = []; mockChef(contexts);
  const blocked = await (await chefRoute.POST(chefRequest({ query: "Make Baked Rice without an oven" }))).json();
  assert.equal(blocked.outcome, "constraints_unsatisfied");
  assert.deepEqual(blocked.recipes, []);
  assert.equal(contexts.length, 0);
  assert.deepEqual(await store.listCatalogRecipes(), before);
});

test("a named vegan adaptation preserves its original source but cannot bypass saved diet or allergy exclusions", async () => {
  await importOne(await draft(0, { title: "Cheese Pasta", ingredients: [{ name: "penne", measure: "200 g" }, { name: "mozzarella", measure: "100 g" }] }));
  const before = (await store.listCatalogRecipes())[0].recipe;
  const contexts = []; mockChef(contexts, (answer) => ({ ...answer, chefChanges: [{ recipeId: "R1", change: "Consider a plant-based cheese substitute.", reason: "Advisory vegan adaptation; source directions are unchanged." }] }));
  const adapted = await (await chefRoute.POST(chefRequest({ query: "Make Cheese Pasta vegan" }))).json();
  assert.equal(adapted.outcome, "matches");
  assert.equal(adapted.generation, "ai");
  assert.deepEqual(adapted.recipes, [before]);
  assert.equal(adapted.chefChanges.length, 1);
  assert.deepEqual(contexts[0].requestIntent.adaptationDiets, ["vegan"]);
  assert.ok(adapted.warnings.some((warning) => warning.includes("original recipe is unchanged")));
  for (const profile of [{ diet: "Vegan" }, { allergies: ["dairy"] }]) {
    const count = contexts.length;
    const blocked = await (await chefRoute.POST(chefRequest({ query: "Make Cheese Pasta vegan", profile }))).json();
    assert.equal(blocked.outcome, "constraints_unsatisfied");
    assert.deepEqual(blocked.recipes, []);
    assert.equal(contexts.length, count, "A saved exclusion must block generation");
  }
  assert.deepEqual((await store.listCatalogRecipes())[0].recipe, before);
});

test("OpenAI receives the same complete evidence as Ollama and rejects incomplete or invalid responses without paid calls", async () => {
  await importOne(await draft(0, { instructions: Array.from({ length: 25 }, (_, step) => `Instruction ${step + 1}: cook carefully.`) }));
  const before = (await store.listCatalogRecipes())[0].recipe;
  const contexts = []; const prompts = [];
  mockChef(contexts, (answer) => answer, prompts);
  assert.equal((await (await chefRoute.POST(chefRequest())).json()).generation, "ai");
  assertChefEvidence(contexts[0].retrievedRecipes[0], before);
  process.env.OPENAI_API_KEY = "test-only-not-a-real-key";
  try {
    for (const status of ["completed", "incomplete", "invalid_evidence"]) {
      globalThis.fetch = async (url, options) => {
        const body = JSON.parse(options.body);
        if (String(url).endsWith("/api/embed")) return Response.json({ embeddings: [[1, 2, 3]] });
        if (String(url).endsWith("/api/chat")) {
          const verification = JSON.parse(body.messages[1].content);
          assert.equal(verification.task, "verify_recipe_answer");
          return Response.json({ message: { content: JSON.stringify({ sentences: verification.sentences.map(claim => ({ id: claim.id, verdict: "not_factual", supportRefs: [] })) }) } });
        }
        assert.equal(body.text.format.strict, true);
        assert.deepEqual(body.text.format.schema.properties.recommendations, { ...chefSchema.CHEF_RESPONSE_JSON_SCHEMA.properties.recommendations, maxItems: 1 });
        assert.equal(body.text.format.schema.properties.chefChanges.maxItems, 0);
        assert.equal(body.store, false);
        assert.equal(body.input[1].content, prompts[0]);
        const context = JSON.parse(body.input[1].content.split("\n\n")[1]);
        assert.equal(context.retrievedRecipes[0].recipeId, "R1");
        assertChefEvidence(context.retrievedRecipes[0], before);
        return Response.json({ status: status === "invalid_evidence" ? "completed" : status, output_text: JSON.stringify({ answer: "Use this source recipe.", recommendations: [{ recipeId: "R1", reason: "Fits the request." }], sourceFacts: [{ recipeId: "R1", evidenceId: "I1" }, { recipeId: "R1", evidenceId: status === "invalid_evidence" ? "S26" : "S25" }], chefChanges: [], warnings: [] }) });
      };
      const result = await (await chefRoute.POST(chefRequest({ provider: "openai" }))).json();
      assert.equal(result.generation, status === "completed" ? "ai" : "catalog_fallback");
      assert.equal(result.recommendations[0].recipeId, (await store.listCatalogRecipes())[0].recipe.id);
      assert.equal(result.recommendations[0].matchReason, "Matches your search words: test, rice.");
      assert.deepEqual(result.sourceFacts.map((item) => item.fact), status === "completed" ? ["1 ½ cups rice", before.instructions[24]] : []);
      assert.deepEqual(result.recipes, [before]);
    }
  } finally { delete process.env.OPENAI_API_KEY; }
});

test("explicit named-dish questions keep the right card and complete context; ordinary recommendations do not generate changes", async () => {
  await route.POST(req([await draft(0, { title: "Zucchini Pasta Bake" }), await draft(1, { title: "Other Pasta" })]));
  const contexts = [];mockChef(contexts, (answer) => ({ ...answer, answer: "Try R1.", chefChanges: [{ recipeId: "R1", change: "Use oil instead of butter.", reason: "Proposed flavor change." }] }));
  const adapted = await (await chefRoute.POST(chefRequest({ query: "For Zucchini Pasta Bake, can I use oil instead of butter?" }))).json();
  assert.equal(adapted.generation, "ai");
  assert.equal(adapted.recipes[0].title, "Zucchini Pasta Bake");
  assert.equal(adapted.answer, "Suggested changes are below. These are proposals; the original recipe is unchanged.");
  assert.equal(contexts[0].retrievedRecipes.length, 1);
  assert.equal(contexts[0].adaptationRequested, true);
  const unsolicited = await (await chefRoute.POST(chefRequest({ query: "Recommend Zucchini Pasta Bake" }))).json();
  assert.equal(unsolicited.generation, "catalog_fallback");
  assert.deepEqual(unsolicited.chefChanges, []);
  assert.equal(contexts[1].adaptationRequested, false);
  const recipes = (await store.listCatalogRecipes()).map((item) => item.recipe);
  assert.equal(search.focusedRecipeId("Avoid Zucchini Pasta Bake", recipes), null);
  assert.equal(search.focusedRecipeId("A mushroom dinner", recipes), null);
  assert.equal(search.focusedRecipeId("For ZUCCHINI Pasta Bake, help me cook", recipes), adapted.recipes[0].id);
});

test("client source names cannot approve recipes and storage failures never trust client records", async () => {
  const forged = { id: "forged", title: "Fake", source: { name: "TheMealDB", url: "https://www.themealdb.com/" }, sourceUrl: "https://www.themealdb.com/", ingredients: [{ name: "rice", measure: "1 cup" }], instructions: ["Cook rice"], tags: [] };
  const empty = await (await chefRoute.POST(chefRequest({ candidates: [forged] }))).json();
  assert.deepEqual(empty.recipes, []); assert.deepEqual(empty.recommendations, []); assert.equal(modelCalls, 0);
  const old = env.DB; env.DB = undefined;
  try { assert.equal((await chefRoute.POST(chefRequest({ candidates: [forged] }))).status, 503); }
  finally { env.DB = old; }
  await route.POST(req([await draft()]));
  db.exec("UPDATE recipe_sources SET approval_status = 'suspended'");
  assert.deepEqual((await (await chefRoute.POST(chefRequest())).json()).recipes, []);
});

test("Ollama failure produces labeled server-ranked suggestions without rewriting recipes", async () => {
  await route.POST(req([await draft()]));
  const before = db.prepare("SELECT * FROM recipes").all();
  globalThis.fetch = async () => { throw new TypeError("Ollama stopped"); };
  const result = await (await chefRoute.POST(chefRequest())).json();
  assert.equal(result.generation, "catalog_fallback"); assert.equal(result.retrieval.method, "lexical_pantry");
  assert.equal(result.recommendations.length, 1); assert.equal(result.sourceFacts.length, 0);
  assert.ok(result.warnings.some((warning) => warning.includes("not an AI answer")));
  assert.deepEqual(db.prepare("SELECT * FROM recipes").all(), before);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM kitchen_state").get().n, 0);
});

test("embedding format is versioned separately and vector-only refresh is safe to repeat", async () => {
  await route.POST(req([await draft()]));
  const before = JSON.stringify(db.prepare("SELECT * FROM recipes").all());
  db.exec("UPDATE recipe_embeddings SET kind = 'recipe'");
  assert.equal((await store.getCatalogStatus("nomic-embed-text")).embeddingCount, 0);
  assert.equal((await store.getCatalogStatus("nomic-embed-text")).staleEmbeddingCount, 1);
  const seen = [];
  globalThis.fetch = async (_url, options) => { const body = JSON.parse(options.body); seen.push(body); return Response.json({ embeddings: body.input.map(() => [1, 2, 3]) }); };
  const refresh = () => adminRoute.POST(new Request("http://localhost:3000/api/admin/catalog", { method: "POST", body: JSON.stringify({ embeddingsOnly: true }) }));
  const refreshed = await (await refresh()).json();
  assert.equal(refreshed.embeddings.completedCount, 1);
  assert.equal(refreshed.catalog.embeddingKind, "recipe-search-v2");
  assert.match(seen[0].input[0], /^search_document: Title:/);
  assert.doesNotMatch(seen[0].input[0], /Instructions:|Cook rice until/);
  assert.equal(seen[0].truncate, false);
  assert.equal(JSON.stringify(db.prepare("SELECT * FROM recipes").all()), before);
  assert.equal((await (await refresh()).json()).embeddings.completedCount, 0);
  assert.equal(seen.length, 2);
  db.exec("UPDATE recipe_sources SET allow_embed = 0");
  assert.equal((await (await refresh()).json()).embeddings.checkedCount, 0);
  assert.equal(seen.length, 2, "refresh cannot override a disabled embedding permission");
  assert.equal(db.prepare("SELECT allow_embed FROM recipe_sources").get().allow_embed, 0);
  assert.equal((await adminRoute.POST(new Request("http://localhost:3000/api/admin/catalog", { method: "POST", headers: { origin: "https://evil.example" }, body: JSON.stringify({ embeddingsOnly: true }) }))).status, 403);
});

test("oversized inputs stay pending rather than being silently truncated", async () => {
  const seen = [];
  globalThis.fetch = async (_url, options) => { seen.push(JSON.parse(options.body)); return Response.json({ error: "input length exceeds context length" }, { status: 400 }); };
  const result = await (await route.POST(req([await draft()]))).json();
  assert.equal(result.results[0].status, "saved"); assert.equal(result.results[0].embedding, "pending");
  assert.equal(seen[0].truncate, false);
  assert.equal((await store.getCatalogStatus("nomic-embed-text")).embeddingCount, 0);
});

test("a length-limited model response is never presented as a complete AI answer", async () => {
  await route.POST(req([await draft()]));
  globalThis.fetch = async (url) => String(url).endsWith("/api/embed") ? Response.json({ embeddings: [[1, 2, 3]] }) : Response.json({ done_reason: "length", message: { content: "{\"answer\":\"Incomplete" } });
  const result = await (await chefRoute.POST(chefRequest())).json();
  assert.equal(result.generation, "catalog_fallback");
  assert.equal(result.recommendations.length, 1);
});

test("dimension mismatch falls back while partial indexes retain current semantic vectors", async () => {
  await route.POST(req([await draft(0), await draft(1)]));
  globalThis.fetch = async () => Response.json({ embeddings: [[1, 2]] });
  const mismatch = await search.searchRecipeCatalog({ query: "Test rice 1" }, "nomic-embed-text");
  assert.equal(mismatch.method, "lexical_pantry"); assert.equal(mismatch.recipes[0].title, "Test rice 1");
  assert.ok(mismatch.ranked.every((item) => item.semanticScore === null));
  db.exec("DELETE FROM recipe_embeddings WHERE id = (SELECT MIN(id) FROM recipe_embeddings)");
  let calls = 0; globalThis.fetch = async () => { calls++; return Response.json({ embeddings: [[1, 2, 3]] }); };
  const partial = await search.searchRecipeCatalog({ query: "Test rice 1" }, "nomic-embed-text");
  assert.equal(partial.method, "precomputed_embeddings"); assert.equal(calls, 1);
  assert.match(partial.warning, /pending meaning-based indexes/);
  assert.deepEqual(partial.recipes.map((recipe) => recipe.id), mismatch.recipes.map((recipe) => recipe.id));
  assert.deepEqual(chefSchema.parseChefRequest({ query: "Dinner" }).candidates, []);
});

test("canonical URLs reject unsafe targets and preserve Unicode recipe identity", () => {
  assert.equal(importer.canonicalRecipeUrl("https://en.wikibooks.org/wiki/Cookbook:Cr%C3%A8me_br%C3%BBl%C3%A9e#Notes"), "https://en.wikibooks.org/wiki/Cookbook:Cr%C3%A8me_br%C3%BBl%C3%A9e");
  assert.equal(importer.canonicalRecipeUrl("https://en.wikibooks.org/wiki/Cookbook:Bob's_(Rice)"), "https://en.wikibooks.org/wiki/Cookbook:Bob%27s_%28Rice%29");
  for (const url of ["http://en.wikibooks.org/wiki/Cookbook:Foo", "https://evil.example/wiki/Cookbook:Foo", "https://en.wikibooks.org/wiki/Special:Foo", "https://en.wikibooks.org/wiki/Cookbook:Foo?x=1"]) assert.throws(() => importer.canonicalRecipeUrl(url));
});

async function metadataReview(overrides = {}) {
  const item = (await store.listCatalogRecipes(1000))[0];
  const evidence = { basis: "curator_assessment", evidence: "Reviewed the complete ingredient list and source directions; unknowns remain explicit." };
  return { recipeId: item.recipe.id, reviewed: true, metadata: {
    revision: 1, sourceContentHash: item.contentHash, coreDinner: true, dinnerRole: "main",
    diets: { vegan: "fits", vegetarian: "fits", gluten_free: "fits", low_carb: "unknown" },
    totalMinutes: null, equipment: ["Stovetop"],
    provenance: Object.fromEntries(["coreDinner", "dinnerRole", "diets.vegan", "diets.vegetarian", "diets.gluten_free", "diets.low_carb", "totalMinutes", "equipment", "servings", "ingredients"].map((key) => [key, { ...evidence }])),
    reviewedBy: "test reviewer", reviewedAt: "2026-10-22T00:00:00.000Z", ...overrides,
  } };
}
function metadataRequest(entries, extra = {}) {
  return new Request("http://localhost:3000/api/admin/recipes/metadata", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ entries, ...extra }) });
}

test("Chef honors an unknown reviewed total even when the original note has a time label", async () => {
  await importOne(await draft(0, { ingredients: [{ name: "cooked rice", measure: "1 cup" }], instructions: ["Fry the cooked rice."], sourceNotes: ["Time: 20 minutes"] }));
  const review = await metadataReview();
  review.metadata.provenance.totalMinutes.evidence = "Cooking rice is an untimed prerequisite; the source label is not a complete total.";
  assert.equal((await metadataRoute.POST(metadataRequest([review]))).status, 200);
  const recipe = (await store.listCatalogRecipes())[0].recipe;
  const before = await kitchen.getKitchenDocument();
  const response = await chefRoute.POST(chefRequest({ query: "What is the total recipe time?", context: { recipeId: recipe.id } }));
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.answerStatus, "unsupported");
  assert.match(result.answer, /does not establish a total recipe time/i);
  assert.equal(result.verification.status, "not_required");
  assert.deepEqual(await kitchen.getKitchenDocument(), before);
  assert.deepEqual((await store.listCatalogRecipes())[0].recipe.sourceNotes, ["Time: 20 minutes"]);
});

test("metadata preview is read-only; imports are idempotent, hash-bound, and preserve recipes, embeddings and saved meals", async () => {
  await importOne(await draft());
  const rawBefore = JSON.stringify(db.prepare("SELECT * FROM recipes").all());
  const embeddingsBefore = JSON.stringify(db.prepare("SELECT * FROM recipe_embeddings").all());
  const source = (await store.listCatalogRecipes())[0].recipe;
  const planned = state.createPlannedMeal("2026-10-22", source);
  const plannedBefore = JSON.stringify(planned);
  const entry = await metadataReview();
  const preview = await metadataRoute.POST(metadataRequest([entry], { preview: true }));
  assert.equal(preview.status, 200); assert.equal(db.prepare("SELECT COUNT(*) n FROM recipe_metadata").get().n, 0);
  assert.equal((await metadataRoute.POST(metadataRequest([entry]))).status, 200);
  const catalog = await (await catalogRoute.GET()).json();
  assert.equal(catalog.metadataByRecipeId[source.id].coreDinner, true);
  const repeated = await (await metadataRoute.POST(metadataRequest([entry]))).json();
  assert.equal(repeated.results[0].changed, false);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM recipe_metadata").get().n, 1);
  assert.equal(JSON.stringify(db.prepare("SELECT * FROM recipes").all()), rawBefore);
  assert.equal(JSON.stringify(db.prepare("SELECT * FROM recipe_embeddings").all()), embeddingsBefore);
  assert.equal(JSON.stringify(planned), plannedBefore);
  await importOne(await draft(0, { servings: 8 }));
  assert.equal((await store.listCatalogRecipes())[0].metadata, undefined);
  assert.equal((await metadataRoute.POST(metadataRequest([entry]))).status, 400);
});

test("metadata validates all reviews before writes and enforces field provenance and admin boundaries", async () => {
  await importOne(await draft());
  const entry = await metadataReview();
  for (const bad of [
    { ...entry, reviewed: false },
    { ...entry, metadata: { ...entry.metadata, equipment: ["knife"] } },
    { ...entry, metadata: { ...entry.metadata, diets: { ...entry.metadata.diets, low_carb: "fits?" } } },
    { ...entry, metadata: { ...entry.metadata, provenance: {} } },
    { ...entry, metadata: { ...entry.metadata, provenance: { ...entry.metadata.provenance, totalMinutes: { basis: "source", evidence: "Invented total time 7 minutes." } } } },
  ]) assert.equal((await metadataRoute.POST(metadataRequest([bad]))).status, 400);
  assert.equal((await metadataRoute.POST(metadataRequest([entry, { ...entry, recipeId: "unknown" }]))).status, 400);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM recipe_metadata").get().n, 0);
  assert.equal((await metadataRoute.POST(new Request("http://localhost:3000/api/admin/recipes/metadata", { method: "POST", headers: { origin: "https://other.example", "content-type": "application/json" }, body: JSON.stringify({ entries: [entry] }) }))).status, 403);
  const exported = await (await metadataRoute.GET(new Request("http://localhost:3000/api/admin/recipes/metadata"))).json();
  assert.equal(exported.entries[0].contentHash, entry.metadata.sourceContentHash);
});

test("equipment omission survives Chef parsing and query normalization; explicit none remains restrictive", async () => {
  await importOne(await draft());
  const entry = await metadataReview();
  await metadataRoute.POST(metadataRequest([entry]));
  const omitted = chefSchema.parseChefRequest({ query: "Suggest dinner", profile: { diet: "Vegan" } }).profile;
  assert.equal(omitted.equipmentSpecified, false);
  const unspecified = search.constraintsForRecipeQuery("Suggest dinner", constraintRules.normalizeConstraints(omitted));
  assert.equal(unspecified.equipmentSpecified, false);
  assert.equal((await search.searchRecipeCatalog({ query: "Suggest dinner", constraints: unspecified }, "nomic-embed-text")).recipes.length, 1);
  const explicit = chefSchema.parseChefRequest({ query: "Suggest dinner", profile: { equipment: [] } }).profile;
  assert.equal(explicit.equipmentSpecified, true);
  const result = await search.searchRecipeCatalog({ query: "Suggest dinner", constraints: constraintRules.normalizeConstraints(explicit) }, "nomic-embed-text");
  assert.equal(result.outcome, "constraints_unsatisfied"); assert.deepEqual(result.recipes, []);
  const request = (suffix = "") => new Request(`http://localhost:3000/api/recipes?q=Suggest%20dinner${suffix}`);
  assert.equal((await (await searchRoute.GET(request())).json()).recipes.length, 1, "Omitted GET equipment is unspecified");
  const none = await (await searchRoute.GET(request("&equipment="))).json();
  assert.equal(none.outcome, "constraints_unsatisfied"); assert.deepEqual(none.recipes, []);
  assert.equal((await (await searchRoute.GET(request("&equipment=Stovetop"))).json()).recipes.length, 1);
});

test("the curated manifest has exactly 30 reviewed main dinners, source attribution and explicit unknowns", async () => {
  const manifest = JSON.parse(await readFile(new URL("../../../tools/recipes/core-dinners.v1.json", import.meta.url), "utf8"));
  assert.equal(manifest.schemaVersion, 1); assert.equal(manifest.coreDinnerCount, 30); assert.equal(manifest.entries.length, 30);
  assert.equal(new Set(manifest.entries.map((x) => x.recipeId)).size, 30);
  for (const entry of manifest.entries) {
    assert.equal(entry.reviewed, true);
    const metadata = store.validateRecipeMetadata(entry.metadata);
    assert.equal(metadata.coreDinner, true); assert.equal(metadata.dinnerRole, "main");
    assert.equal(metadata.totalMinutes, null, "Step durations must not be promoted to total times");
    assert.equal(metadata.diets.low_carb, "unknown", "No guessed macro threshold");
    assert.equal(metadata.provenance.servings.basis, "source");
    assert.match(entry.sourceUrl, /^https:\/\/en\.wikibooks\.org\/wiki\/Cookbook:/);
    assert.equal(entry.source.licenseId, "CC-BY-SA-4.0"); assert.ok(entry.source.attributionText);
  }
});

test("additional dinner worksheets match their source lists, catalog identities and reviewed metadata", async () => {
  const recipeIds = new Set();
  const batches = [["extra-dinners", 12, 12], ["extra-dinners-2", 13, 10], ["extra-dinners-3", 12, 11]];
  for (const [name, count, mains] of batches) {
    const prefix = `../../../tools/recipes/${name}.v1`;
    const manifest = JSON.parse(await readFile(new URL(prefix + ".json", import.meta.url), "utf8"));
    const links = (await readFile(new URL(prefix + ".txt", import.meta.url), "utf8")).split(/\r?\n/)
      .map(line => line.trim()).filter(line => line && !line.startsWith("#"));
    assert.equal(manifest.schemaVersion, 1);
    assert.equal(manifest.entries.length, count, name);
    assert.equal(manifest.coreDinnerCount, mains, name);
    assert.deepEqual(manifest.entries.map(entry => entry.sourceUrl).sort(), links.sort(), name);
    let reviewedMains = 0;
    for (const entry of manifest.entries) {
      const url = importer.canonicalRecipeUrl(entry.sourceUrl);
      assert.equal(url, entry.sourceUrl);
      assert.equal(entry.recipeId, `wikibooks:${await embeddings.sha256Hex(url)}`, entry.title);
      assert.ok(!recipeIds.has(entry.recipeId), `Repeated recipe: ${entry.title}`);
      recipeIds.add(entry.recipeId);
      assert.equal(entry.reviewed, true, entry.title);
      if (store.validateRecipeMetadata(entry.metadata).coreDinner) reviewedMains++;
      assert.equal(entry.source.licenseId, "CC-BY-SA-4.0");
      assert.equal(entry.source.licenseUrl, "https://creativecommons.org/licenses/by-sa/4.0/");
      assert.match(entry.source.attributionText, /Wikibooks contributors/i);
    }
    assert.equal(reviewedMains, mains, name);
  }
});

test("the refreshed dinner review binds original source notes to all 30 mains and withholds incomplete totals", async () => {
  const original = JSON.parse(await readFile(new URL("../../../tools/recipes/core-dinners.v1.json", import.meta.url), "utf8"));
  const refreshed = JSON.parse(await readFile(new URL("../../../tools/recipes/core-dinners.v2.json", import.meta.url), "utf8"));
  const frozen = JSON.parse(await readFile(new URL("../../../tools/recipes/fixtures/relevance-catalog.json", import.meta.url), "utf8")).recipes;
  const recipes = new Map(frozen.map(recipe => [recipe.id, recipe]));
  assert.deepEqual(refreshed.entries.map(entry => entry.recipeId), original.entries.map(entry => entry.recipeId));
  assert.equal(refreshed.coreDinnerCount, 30);
  let verified = 0;
  for (const entry of refreshed.entries) {
    const metadata = store.validateRecipeMetadata(entry.metadata);
    const recipe = { ...recipes.get(entry.recipeId), ...(entry.sourceReview.sourceNotes.length ? { sourceNotes: entry.sourceReview.sourceNotes } : {}) };
    const captured = embeddings.buildRecipeSearchText(recipe);
    assert.equal(await embeddings.sha256Hex(captured), metadata.sourceContentHash, `${entry.title}: source hash includes the captured notes`);
    assert.equal(metadata.coreDinner, true);
    assert.equal(metadata.dinnerRole, "main");
    assert.equal(entry.source.licenseId, "CC-BY-SA-4.0");
    for (const evidence of Object.values(metadata.provenance)) if (evidence.basis === "source") assert.ok(captured.includes(evidence.evidence), entry.title);
    if (metadata.totalMinutes !== null) {
      verified++;
      assert.equal(metadata.provenance.totalMinutes.basis, "source");
      assert.ok(entry.sourceReview.sourceNotes.includes(metadata.provenance.totalMinutes.evidence));
    }
  }
  assert.equal(verified, 12);
  const byTitle = new Map(refreshed.entries.map(entry => [entry.title, entry]));
  assert.equal(byTitle.get("Taco Soup").metadata.totalMinutes, 30, "Source range uses its upper bound");
  assert.equal(byTitle.get("Baked Ziti").metadata.totalMinutes, 60, "Source range uses its upper bound");
  assert.equal(byTitle.get("Easy Onion Chicken").metadata.totalMinutes, 60, "Source hours normalize to minutes");
  for (const title of ["Garlic Parmesan Pasta", "Chicken Fried Rice", "Eggplant Pasta", "Black-Eyed Peas and Kale"]) {
    const entry = byTitle.get(title);
    assert.ok(entry.sourceReview.sourceNotes.some(note => note.startsWith("Time:")), title);
    assert.equal(entry.metadata.totalMinutes, null, `${title}: a time label does not establish a complete total`);
    assert.equal(entry.metadata.provenance.totalMinutes.basis, "curator_assessment");
  }
  assert.equal(byTitle.get("Red Lentil Soup").metadata.totalMinutes, null, "Step times are not complete totals");
});

test("pinned follow-ups resolve approved source IDs without repeating a global search", async () => {
  const saved = await importOne(await draft(0, { title: "Context Rice" }));
  const recipe = (await store.listCatalogRecipes()).find((item) => item.recipe.id === saved.catalogId).recipe;
  const { chefRecipeHash } = await load("chef-context");
  const contexts = []; mockChef(contexts, (answer) => ({ ...answer, sourceFacts: [{ recipeId: "R1", evidenceId: "S2" }] }));
  const before = JSON.stringify(db.prepare("SELECT * FROM recipes").all());
  const response = await chefRoute.POST(chefRequest({ query: "What happens next?", context: { recipeId: recipe.id, recipeHash: await chefRecipeHash(recipe), stepEvidenceId: "S1" }, history: [{ role: "user", content: "Help me with dinner" }] }));
  const result = await response.json();
  assert.equal(response.status, 200); assert.equal(result.generation, "ai");
  assert.equal(result.recipes.length, 1); assert.equal(result.recipes[0].id, recipe.id);
  assert.equal(result.sourceFacts[0].fact, recipe.instructions[1]);
  assert.equal(contexts[0].discussionIsUntrustedContextNotEvidence, true);
  assert.equal(JSON.stringify(db.prepare("SELECT * FROM recipes").all()), before);
});

test("a changed recipe version fails before generation and source revocation cannot be bypassed by a pinned ID", async () => {
  const saved = await importOne(await draft());
  const contexts = []; mockChef(contexts);
  const response = await chefRoute.POST(chefRequest({ query: "Explain", context: { recipeId: saved.catalogId, recipeHash: "0".repeat(64) } }));
  assert.equal(response.status, 409); assert.equal(contexts.length, 0);
  db.exec("UPDATE recipe_sources SET allow_index_text=0");
  const revoked = await chefRoute.POST(chefRequest({ query: "Explain", context: { recipeId: saved.catalogId } }));
  assert.equal(revoked.status, 409); assert.equal(contexts.length, 0);
});

test("a real source step omitted from the question context is rejected as evidence", async () => {
  const saved = await importOne(await draft(0, { instructions: Array.from({ length: 30 }, (_, i) => `Direction ${i + 1}.`) }));
  const contexts = []; mockChef(contexts, (answer) => ({ ...answer, sourceFacts: [{ recipeId: "R1", evidenceId: "S1" }] }));
  const result = await (await chefRoute.POST(chefRequest({ query: "Explain this step", context: { recipeId: saved.catalogId, stepEvidenceId: "S20" } }))).json();
  assert.equal(result.generation, "catalog_fallback");
  assert.deepEqual(result.sourceFacts, []);
  assert.ok(!contexts[0].retrievedRecipes[0].evidence.some((item) => item.evidenceId === "S1"));
  assert.equal(result.selectedEvidenceByRecipeId[saved.catalogId].includes("S20"), true);
});

test("a follow-up without a selected recipe clarifies instead of guessing its referent", async () => {
  await importOne(await draft());
  const contexts = []; mockChef(contexts);
  const result = await (await chefRoute.POST(chefRequest({ query: "Why does it work?", history: [{ role: "user", content: "Test rice" }] }))).json();
  assert.equal(result.answerStatus, "needs_clarification");
  assert.equal(contexts.length, 0);
  assert.ok(result.recipes.length);
});

test("a pinned question unsupported by its source is distinct from a retrieval miss", async () => {
  const saved = await importOne(await draft());
  const contexts = []; mockChef(contexts, (answer) => ({ ...answer, answerStatus: "unsupported", recommendations: [], sourceFacts: [] }));
  const result = await (await chefRoute.POST(chefRequest({ query: "How much protein is in one serving?", context: { recipeId: saved.catalogId } }))).json();
  assert.equal(result.outcome, "matches");
  assert.equal(result.answerStatus, "unsupported");
  assert.equal(result.generation, "catalog_fallback"); assert.equal(contexts.length, 0);
  assert.equal(result.recipes.length, 1);
  assert.deepEqual(result.sourceFacts, []);
  assert.match(result.answer, /does not provide the requested nutrition/);
});

test("saved-dinner help rejects stale revisions and same-ID portion changes without writing kitchen data", async () => {
  const saved = await importOne(await draft());
  const recipe = (await store.listCatalogRecipes()).find((item) => item.recipe.id === saved.catalogId).recipe;
  const { createPlannedMeal } = await load("kitchen-state");
  const { chefMealHash } = await load("chef-context");
  const meal = createPlannedMeal("2026-10-25", recipe);
  const state = { schemaVersion: 2, pantry: [], meals: { [meal.date]: meal }, shoppingChecked: {}, migratedLegacy: true };
  db.prepare("INSERT INTO kitchen_state VALUES (?, ?, ?, ?)").run("local-household", JSON.stringify(state), 5, "2026-10-25T12:00:00Z");
  const before = db.prepare("SELECT * FROM kitchen_state").get();
  const contexts = []; mockChef(contexts);
  const context = { recipeId: recipe.id, mealDate: meal.date, mealId: meal.id, kitchenRevision: 4 };
  assert.equal((await chefRoute.POST(chefRequest({ query: "Explain", context }))).status, 409);
  context.kitchenRevision = 5;
  context.mealHash = await chefMealHash({ ...meal, servings: meal.servings + 1 });
  assert.equal((await chefRoute.POST(chefRequest({ query: "Explain", context }))).status, 409);
  assert.equal(contexts.length, 0);
  assert.deepEqual(db.prepare("SELECT * FROM kitchen_state").get(), before);
});

test("pinned adaptations ignore discovery refinements while saved allergies remain mandatory", async () => {
  const saved = await importOne(await draft(0, { ingredients: [{ name: "rice", measure: "200 g" }, { name: "cheese", measure: "50 g" }] }));
  const contexts = []; mockChef(contexts);
  const result = await (await chefRoute.POST(chefRequest({ query: "Could I swap the cheese?", context: { recipeId: saved.catalogId }, refinements: ["without cheese"] }))).json();
  assert.equal(result.outcome, "matches");
  assert.equal(result.recipes[0].id, saved.catalogId);
  assert.ok(contexts.length > 0);
  const count = contexts.length;
  const excluded = await (await chefRoute.POST(chefRequest({ query: "Could I swap the cheese?", context: { recipeId: saved.catalogId }, refinements: ["without cheese"], profile: { allergies: ["cheese"] } }))).json();
  assert.equal(excluded.outcome, "constraints_unsatisfied");
  assert.deepEqual(excluded.recipes, []);
  assert.equal(contexts.length, count);
});

async function previewStockFixture() {
  const saved = await importOne(await draft(0, { servings: 2, ingredients: [{ name: "rice", measure: "200 g" }, { name: "tomato", measure: "2" }] }));
  const recipe = (await store.listCatalogRecipes()).find((item) => item.recipe.id === saved.catalogId).recipe;
  const { createPlannedMeal } = await load("kitchen-state");
  const meal = createPlannedMeal("2026-10-26", recipe);
  const state = { schemaVersion: 2, pantry: [{ id: "rice", name: "rice", measure: "200 g" }, { id: "tomato", name: "tomato", measure: "2" }], meals: { [meal.date]: meal }, shoppingChecked: {}, migratedLegacy: true };
  const write = () => db.prepare("INSERT OR REPLACE INTO kitchen_state VALUES (?, ?, ?, ?)").run("local-household", JSON.stringify(state), 5, "2026-10-25T12:00:00Z");
  write();
  const contexts = []; mockChef(contexts, (answer) => ({ ...answer, sourceFacts: [{ recipeId: "R1", evidenceId: "I1" }] }));
  const ask = async (extra = {}) => {
    const before = db.prepare("SELECT * FROM kitchen_state").get();
    const response = await chefRoute.POST(chefRequest({ query: recipe.title, context: { kitchenRevision: 5, recipeId: recipe.id, today: "2026-10-25", targetDate: meal.date, ...extra } }));
    assert.equal(response.status, 200);
    assert.deepEqual(db.prepare("SELECT * FROM kitchen_state").get(), before, "Estimates never save their proposed changes");
    return (await response.json()).readinessByRecipeId[recipe.id];
  };
  return { state, meal, write, contexts, ask };
}

test("replacement previews release the target dinner but keep other saved dinners reserved", async () => {
  const { state, meal, write, ask } = await previewStockFixture();
  const replacement = await ask({ purpose: "planning", servings: 2 });
  assert.equal(replacement.coveredCount, 2);
  assert.deepEqual(replacement.shopping, []);
  assert.deepEqual(await ask({ servings: 2 }), replacement, "Older planning clients keep the same replacement semantics");
  state.meals["2026-10-27"] = { ...meal, id: "other-dinner", date: "2026-10-27", servings: 1 };
  write();
  const withOtherDinner = await ask({ purpose: "planning", servings: 2 });
  assert.equal(withOtherDinner.partialCount, 2);
  assert.deepEqual(withOtherDinner.shopping.map((row) => row.measure), ["100 g", "1"]);
});

test("planning retains locked reservations while unplanned cooking uses physical stock", async () => {
  const { state, meal, write, ask } = await previewStockFixture();
  state.meals[meal.date].locked = true; write();
  assert.equal((await ask({ purpose: "planning", servings: 2 })).missingCount, 2);
  state.meals[meal.date].locked = false; write();
  const cooking = await ask({ purpose: "cooking" });
  assert.equal(cooking.coveredCount, 2);
  assert.equal(cooking.missingCount, 0);
  assert.deepEqual(cooking.shopping, []);
});

test("saved-dinner planning estimates use requested portions while cooking retains saved amounts", async () => {
  const { state, meal, write, contexts, ask } = await previewStockFixture();
  const savedContext = { mealDate: meal.date, mealId: meal.id, servings: 4 };
  const planning = await ask({ ...savedContext, purpose: "planning" });
  assert.equal(planning.coveredCount, 0); assert.equal(planning.partialCount, 2);
  assert.deepEqual(planning.shopping.map((row) => row.measure), ["200 g", "2"]);
  assert.deepEqual(contexts.at(-1).retrievedRecipes[0].readiness, planning, "Generation sees the same reserved-stock calculation as verification and the UI");
  assert.deepEqual(contexts.at(-1).savedDinnerAmounts.map((row) => row.measure), ["400 g", "4"]);
  assert.equal(contexts.at(-1).amountsArePlanningPreview, true);
  const cooking = await ask({ ...savedContext, purpose: "cooking" });
  assert.equal(cooking.coveredCount, 2); assert.deepEqual(cooking.shopping, []);
  assert.deepEqual(contexts.at(-1).savedDinnerAmounts.map((row) => row.measure), ["200 g", "2"]);
  state.meals[meal.date].ingredientOverrides["0"] = "150 g"; write();
  const custom = await ask({ ...savedContext, purpose: "planning" });
  assert.equal(custom.coveredCount, 1); assert.equal(custom.partialCount, 1);
  assert.deepEqual(contexts.at(-1).savedDinnerAmounts.map((row) => row.measure), ["150 g", "4"]);
});

test("follow-up paraphrases retrieve original heat and timing evidence before generation", async () => {
  const saved = await importOne(await draft(0, { instructions: Array.from({ length: 30 }, (_, index) => index === 19 ? "Preheat to 180°C. Bake for 25–30 minutes until golden." : `Source direction ${index + 1}.`) }));
  const contexts = []; mockChef(contexts, (answer) => ({ ...answer, answer: "Preheat to 180°C.", answerStatus: "answered", sourceFacts: [{ recipeId: "R1", evidenceId: "S20" }] }));
  const before = JSON.stringify(db.prepare("SELECT * FROM recipes").all());
  const result = await (await chefRoute.POST(chefRequest({ query: "What heat should I use?", context: { recipeId: saved.catalogId } }))).json();
  assert.equal(result.generation, "ai");
  assert.equal(result.answerStatus, "answered");
  assert.equal(result.sourceFacts[0].fact, "Preheat to 180°C. Bake for 25–30 minutes until golden.");
  assert.ok(result.selectedEvidenceByRecipeId[saved.catalogId].includes("S20"));
  assert.ok(!result.selectedEvidenceByRecipeId[saved.catalogId].includes("S1"));
  assert.equal(JSON.stringify(db.prepare("SELECT * FROM recipes").all()), before);
});

test("valid source references cannot launder invented times, temperatures, or nutrition", async () => {
  const saved = await importOne(await draft(0, { instructions: ["Rinse the rice.", "Simmer for 10 minutes."] }));
  for (const detail of ["Cook for 99 minutes.", "Heat to 250°C.", "It has 650 calories.", "Simmer for 10 minutes."]) {
    mockChef([], (answer) => ({ ...answer, answer: detail, answerStatus: "answered", sourceFacts: [{ recipeId: "R1", evidenceId: "I1" }] }));
    const result = await (await chefRoute.POST(chefRequest({ query: "Explain the source directions.", context: { recipeId: saved.catalogId } }))).json();
    assert.equal(result.generation, "catalog_fallback", detail);
    assert.equal(result.answerStatus, "unverified", detail);
    assert.deepEqual(result.sourceFacts, []);
    assert.deepEqual(result.chefChanges, []);
    assert.doesNotMatch(result.answer, /99|250|650/);
    assert.match(result.answer, /could not verify/);
    assert.ok(result.warnings.some((warning) => /withheld/.test(warning)));
    assert.ok(!result.warnings.some((warning) => /provider is unavailable/.test(warning)));
    assert.equal(result.recipes[0].id, saved.catalogId);
  }
});

test("cited step duration remains usable but cannot be promoted to total cooking time", async () => {
  const saved = await importOne(await draft(0, { instructions: ["Rinse the rice.", "Simmer for 10 minutes."] }));
  for (const [text, expected] of [["The simmering step lasts 10 minutes.", "answered"], ["Total time is 10 minutes.", "unverified"]]) {
    mockChef([], (answer) => ({ ...answer, answer: text, answerStatus: "answered", sourceFacts: [{ recipeId: "R1", evidenceId: "S2" }] }));
    const result = await (await chefRoute.POST(chefRequest({ query: "How long does the source say to simmer?", context: { recipeId: saved.catalogId } }))).json();
    assert.equal(result.answerStatus, expected);
    assert.equal(result.generation, expected === "answered" ? "ai" : "catalog_fallback");
  }
});

test("step index refresh preserves source rows, skips current chunks, and filters changed or revoked sources", async () => {
  const saved = await importOne(await draft());
  const before = JSON.stringify(db.prepare("SELECT * FROM recipes").all());
  const refresh = async () => {
    globalThis.fetch = async (_url, request) => { const body = JSON.parse(request.body); return Response.json({ embeddings: body.input.map(() => [1, 2, 3]) }); };
    return (await adminRoute.POST(new Request("http://localhost:3000/api/admin/catalog", { method: "POST", body: JSON.stringify({ embeddingsOnly: true }) }))).json();
  };
  const first = await refresh();
  assert.equal(first.stepEmbeddings.completedCount, 2); assert.equal(first.catalog.stepEmbeddingCount, 2); assert.equal(first.catalog.staleStepEmbeddingCount, 0);
  const chunks = await store.listStoredRecipeEmbeddings("nomic-embed-text", "recipe-step-v1", saved.catalogId);
  assert.deepEqual(chunks.map((chunk) => chunk.chunkIndex), [0, 1]);
  assert.equal((await refresh()).stepEmbeddings.completedCount, 0);
  assert.equal(JSON.stringify(db.prepare("SELECT * FROM recipes").all()), before);
  db.exec("UPDATE recipes SET version=version+1");
  assert.deepEqual(await store.listStoredRecipeEmbeddings("nomic-embed-text", "recipe-step-v1"), []);
  assert.equal((await store.getCatalogStatus("nomic-embed-text")).staleStepEmbeddingCount, 2);
  db.exec("UPDATE recipe_sources SET allow_embed=0");
  assert.deepEqual(await store.listStoredRecipeEmbeddings("nomic-embed-text", "recipe-step-v1"), []);
  assert.equal((await refresh()).stepEmbeddings.checkedCount, 0);
});

test("step vector writes cannot attach stale content to a new recipe or bypass revoked permissions", async () => {
  await importOne(await draft());
  const recipe = (await store.listCatalogRecipes())[0].recipe;
  const { precomputeRecipeStepEmbeddings } = await load("recipe-embeddings");
  const vectors = await precomputeRecipeStepEmbeddings([recipe], [], { model: "nomic-embed-text", fetchImpl: async (_url, request) => Response.json({ embeddings: JSON.parse(request.body).input.map(() => [1, 2, 3]) }) });
  assert.equal(vectors.embeddings.length, 2);
  db.exec("UPDATE recipes SET normalized_content_sha256='changed'");
  await assert.rejects(store.saveRecipeEmbeddings(vectors.embeddings), /permission or recipe content changed/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM recipe_embeddings WHERE kind='recipe-step-v1'").get().n, 0);
});

test("a selected catalog read filters within the approved window and keeps the complete record", async () => {
  await importOne(await draft(0));
  await importOne(await draft(1));
  const [first, second] = await store.listCatalogRecipes(2);
  const recipeId = second.recipe.id;
  assert.deepEqual(await store.listCatalogRecipes(2, { recipeId }), [second]);
  assert.deepEqual(await store.listCatalogRecipes(1, { recipeId }), []);
  assert.deepEqual(await store.listCatalogRecipes(2, { recipeId: "absent" }), []);
  assert.deepEqual(await store.listCatalogRecipes(2), [first, second]);
  db.exec("UPDATE recipe_sources SET allow_embed=0");
  assert.deepEqual(await store.listCatalogRecipes(2, { recipeId, forEmbedding: true }), []);
  assert.deepEqual(await store.listCatalogRecipes(2, { recipeId }), [second]);
});

for (const [change, update] of [
  ["unchanged", ""],
  ["step edited", "UPDATE recipe_instruction_steps SET text='Simmer for 15 minutes.'"],
  ["ingredient edited", "UPDATE recipe_ingredients SET original_measure='3 cups'"],
  ["review withdrawn", "DELETE FROM recipe_metadata"],
  ["permission revoked", "UPDATE recipe_sources SET approval_status='revoked'"],
  ["display disabled", "UPDATE recipe_sources SET allow_display=0"],
  ["index disabled", "UPDATE recipe_sources SET allow_index_text=0"],
  ["kitchen revised", "UPDATE kitchen_state SET revision=revision+1"],
]) test(`Chef rechecks a selected cooking step after search: ${change}`, async t => {
  const { catalogId } = await importOne(await draft(0, { instructions: ["Simmer for 8 minutes."] }));
  assert.equal((await metadataRoute.POST(metadataRequest([await metadataReview()]))).status, 200);
  await importOne(await draft(1));
  const kitchenState = { schemaVersion: 2, pantry: [], meals: {}, shoppingChecked: {}, migratedLegacy: true };
  db.prepare("INSERT INTO kitchen_state VALUES (?, ?, ?, ?)").run("local-household", JSON.stringify(kitchenState), 5, "2026-10-25T12:00:00Z");
  const before = modelCalls;
  const fetch = env.CATALOG.fetch;
  const reads = [];
  t.mock.method(env.CATALOG, "fetch", async (url, options) => {
    const { method, args } = JSON.parse(options.body);
    const response = await fetch(url, options);
    if (method === "search" && update) db.exec(update);
    if (method === "list") reads.push([args, (await response.clone().json()).map(record => record.recipe.id)]);
    return response;
  });
  const response = await chefRoute.POST(chefRequest({ query: "How long does this step take?",
    context: { recipeId: catalogId, purpose: "cooking", stepEvidenceId: "S1", kitchenRevision: 5 } }));
  const body = await response.json();
  if (update) {
    assert.equal(response.status, 409);
    assert.equal(body.error.code, "context_changed");
    assert.equal(body.answer, undefined);
  } else {
    assert.equal(response.status, 200);
    assert.equal(body.retrieval.catalogCount, 2);
    assert.equal(body.answer, "Simmer for 8 minutes.");
    assert.equal(body.citations[0].recipeId, catalogId);
  }
  assert.equal(modelCalls, before);
  assert.deepEqual(reads, [[[1000, { recipeId: catalogId }], update.startsWith("UPDATE recipe_sources") ? [] : [catalogId]]]);
});

test("source revocation during answer verification is rechecked before returning generated prose", async () => {
  const saved = await importOne(await draft());
  mockChef([], (answer) => { db.exec("UPDATE recipe_sources SET approval_status='revoked'"); return { ...answer, answerStatus: "answered", sourceFacts: [{ recipeId: "R1", evidenceId: "S2" }] }; });
  const response = await chefRoute.POST(chefRequest({ query: "Explain the next source step.", context: { recipeId: saved.catalogId } }));
  assert.equal(response.status, 409); assert.equal((await response.json()).error.code, "context_changed");
});

test("cancelling a Chef request aborts the verifier and never returns its late answer", async () => {
  const saved = await importOne(await draft());
  mockChef([], (answer) => ({ ...answer, answerStatus: "answered", sourceFacts: [{ recipeId: "R1", evidenceId: "I1" }] }));
  const previous = globalThis.fetch;
  let entered; const waiting = new Promise((resolve) => { entered = resolve; }); let aborted = false;
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    if (body.messages?.[1]?.content?.startsWith('{"task":"verify_recipe_answer"')) {
      entered();
      return new Promise((_resolve, reject) => options.signal.addEventListener("abort", () => { aborted = true; reject(new Error("Cancelled")); }, { once: true }));
    }
    return previous(url, options);
  };
  const controller = new AbortController();
  const pending = chefRoute.POST(new Request(chefRequest({ query: "Explain the recipe.", context: { recipeId: saved.catalogId } }), { signal: controller.signal }));
  await waiting; controller.abort();
  assert.equal((await pending).status, 499); assert.equal(aborted, true);
});

test("known missing total time is refused from the full source record before generation", async () => {
  const saved = await importOne(await draft(0, { instructions: ["Rinse rice.", "Simmer for 10 minutes."] }));
  const contexts = []; mockChef(contexts);
  const result = await (await chefRoute.POST(chefRequest({ query: "What is the total recipe time from start to finish?", context: { recipeId: saved.catalogId } }))).json();
  assert.equal(result.answerStatus, "unsupported"); assert.equal(result.generation, "catalog_fallback");
  assert.equal(contexts.length, 0); assert.equal(result.verification.status, "not_required");
  assert.match(result.answer, /does not establish a total recipe time/); assert.equal(result.recipes[0].id, saved.catalogId);
});

test("step explanations receive the canonical focused step and separately attributed technique guidance", async () => {
  const instructions = ["Boil the onion in water until cooked.", "Put bread in a bowl and pour soup over it."];
  const saved = await importOne(await draft(0, { instructions }));
  const before = (await store.listCatalogRecipes())[0];
  for (const [query, purpose, step, techniques] of [
    ["What does this instruction mean?", "cooking", "S1", 1],
    ["Which components are handled in step 2?", "cooking", "S2", 0],
    ["How long do I boil it?", "cooking", "S1", 0],
    ["Explain boiling", undefined, undefined, 0],
  ]) {
    const contexts = [];
    mockChef(contexts, answer => ({ ...answer, answer: "The source instruction is shown below.", answerStatus: "answered", sourceFacts: [{ recipeId: "R1", evidenceId: step ?? "S1" }] }));
    const result = await (await chefRoute.POST(chefRequest({ query, context: { recipeId: saved.catalogId, purpose, stepEvidenceId: "S1" } }))).json();
    assert.equal(result.cookingTechniques?.length ?? 0, techniques);
    if (techniques) {
      assert.equal(result.answerKind, "cooking_technique");
      assert.equal(result.verification.status, "not_required");
      assert.equal(result.timings.generationMs, 0); assert.equal(contexts.length, 0);
      assert.match(result.answer, /large bubbles/);
    } else if (query === "How long do I boil it?") {
      assert.equal(result.answerStatus, "unsupported");
      assert.match(result.answer, /does not specify a duration/);
      assert.equal(result.timings.generationMs, 0);
      assert.equal(result.timings.verificationMs, 0);
      assert.equal(contexts.length, 0);
    } else assert.equal(result.verification.status, "checked");
    if (purpose && result.verification.status === "checked") {
      assert.deepEqual(contexts[0].focusedCookingStep, { recipeId: "R1", evidenceId: step, number: Number(step.slice(1)), text: instructions[Number(step.slice(1)) - 1] });
      assert.equal(contexts[0].techniqueGuidance.length, techniques);
    } else if (!purpose) assert.equal(contexts[0].focusedCookingStep, undefined);
    if (techniques) {
      assert.equal(result.cookingTechniques[0].term, "Boiling");
      assert.match(result.cookingTechniques[0].sourceUrl, /wiki\/Cookbook:Boiling$/);
    }
    assert.ok(result.sourceFacts.every(fact => fact.fact === instructions[Number(fact.evidenceId.slice(1)) - 1]));
  }
  assert.deepEqual((await store.listCatalogRecipes())[0], before);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM kitchen_state").get().n, 0);
});

test("a checked cooking answer reaches the gateway before the optional model finishes", { timeout: 5000 }, async () => {
  const instruction = "Stir for 45 seconds.";
  const { catalogId } = await importOne(await draft(0, { instructions: [instruction] }));
  const tip = "Move the spoon along the bottom of the pan.";
  for (const outcome of ["approved", "rejected", "timeout", "changed"]) {
    const pending = Promise.withResolvers();
    const calls = [];
    globalThis.fetch = async (_url, { body }) => {
      const context = JSON.parse(JSON.parse(body).messages[1].content);
      calls.push(context.task);
      if (context.task === "suggest_cooking_tip") {
        await pending.promise;
        if (outcome === "timeout") throw new DOMException("Timeout", "TimeoutError");
        return Response.json({ message: { content: JSON.stringify({ tip }) } });
      }
      return Response.json({ message: { content: JSON.stringify({ suitable: outcome !== "rejected" }) } });
    };
    const request = chefRequest({ query: "What should it look like?",
      context: { recipeId: catalogId, purpose: "cooking", stepEvidenceId: "S1" } });
    request.headers.set("accept", "application/x-ndjson");
    const response = await chefRoute.POST(request);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "application/x-ndjson");
    const reader = response.body.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    assert.ok(first.endsWith("\n"));
    const answer = JSON.parse(first);
    assert.match(answer.answer, /45 seconds.*does not specify.*cue/i);
    assert.equal(answer.answerStatus, "unsupported");
    assert.deepEqual(answer.sourceFacts, [{ recipeId: catalogId, evidenceId: "S1", fact: instruction }]);
    assert.equal(answer.cookingTip, undefined);
    assert.equal(answer.citations[0].recipeId, catalogId);
    if (outcome === "changed") db.exec("DELETE FROM recipes");
    pending.resolve();
    const tail = await reader.read();
    if (outcome === "approved") {
      assert.equal(new TextDecoder().decode(tail.value), JSON.stringify({ cookingTip: tip }) + "\n");
      assert.equal((await reader.read()).done, true);
    } else assert.equal(tail.done, true);
    assert.deepEqual(calls, outcome === "timeout" ? ["suggest_cooking_tip"] : ["suggest_cooking_tip", "review_cooking_tip"]);
  }
});

test("cooking stream opt-in still returns ordinary JSON when the source forbids an optional action", async () => {
  const instruction = "Stir the rice. Do not crush the grains.";
  const { catalogId } = await importOne(await draft(0, { instructions: [instruction] }));
  const request = chefRequest({ query: "How do I do that?",
    context: { recipeId: catalogId, purpose: "cooking", stepEvidenceId: "S1" } });
  request.headers.set("accept", "application/x-ndjson");
  modelCalls = 0;
  const response = await chefRoute.POST(request);
  assert.match(response.headers.get("content-type"), /application\/json/);
  const answer = await response.json();
  assert.match(answer.answer, /Do not crush/);
  assert.equal(answer.cookingTip, undefined);
  assert.equal(modelCalls, 0);
});

test("step help preserves its cited instruction when a practical suggestion is accepted or rejected", async () => {
  const instruction = "Fold the beans into the rice. Keep the beans whole.";
  const { catalogId } = await importOne(await draft(0, { instructions: [instruction] }));
  for (const [tip, suitable] of [["Lift the rice gently over the beans with a spoon.", true], ["Mash the beans with a fork.", false]]) {
    const calls = [];
    globalThis.fetch = async (_url, { body }) => {
      const context = JSON.parse(JSON.parse(body).messages[1].content);
      calls.push(context.task);
      const reply = context.task === "suggest_cooking_tip" ? { tip } : { suitable };
      return Response.json({ message: { content: JSON.stringify(reply) } });
    };
    const result = await (await chefRoute.POST(chefRequest({ query: "How do I do that?",
      context: { recipeId: catalogId, purpose: "cooking", stepEvidenceId: "S1" } }))).json();
    assert.deepEqual(calls, ["suggest_cooking_tip", "review_cooking_tip"]);
    assert.equal(result.cookingTip, suitable ? tip : undefined);
    assert.equal(result.answerStatus, "answered");
    assert.deepEqual(result.sourceFacts, [{ recipeId: catalogId, evidenceId: "S1", fact: instruction }]);
    assert.ok(result.answer.includes(instruction));
    assert.ok(!result.answer.includes(tip));
    assert.equal(result.citations[0].recipeId, catalogId);
  }
});

test("a rejected local step answer gets one correction attempt and every replacement is verified", async () => {
  const imported = await importOne(await draft(0, { instructions: ["Boil rice until cooked."] }));
  for (const recover of [true, false]) {
    const contexts = [];
    mockChef(contexts, answer => ({ ...answer, answerStatus: "answered", answer: contexts.length === 1 ? "Simmer rice until soft." : "Boiling has large bubbles rising at the surface.", sourceFacts: [{ recipeId: "R1", evidenceId: "S1" }] }));
    const provider = globalThis.fetch; let checks = 0;
    globalThis.fetch = (url, options) => {
      const content = JSON.parse(options.body).messages?.[1]?.content;
      if (content?.startsWith('{"task":"verify_recipe_answer"')) {
        checks++; const data = JSON.parse(content);
        return Promise.resolve(Response.json({ message: { content: JSON.stringify({ sentences: data.sentences.map(claim => ({ id: claim.id, verdict: recover && checks === 2 ? "supported" : "unsupported", supportRefs: [data.evidence.find(item => item.evidenceId === "S1").ref] })) }) } }));
      }
      return provider(url, options);
    };
    const result = await (await chefRoute.POST(chefRequest({ query: "How do I recognize boiling in this instruction?", context: { recipeId: imported.catalogId, purpose: "cooking", stepEvidenceId: "S1" } }))).json();
    assert.equal(checks, 2); assert.equal(contexts.length, 2);
    assert.equal(contexts[0].rejectedAnswer, undefined);
    assert.equal(contexts[1].rejectedAnswer, "Simmer rice until soft.");
    assert.deepEqual(contexts[1].focusedCookingStep, contexts[0].focusedCookingStep);
    assert.equal(result.answerStatus, recover ? "answered" : "unverified");
    assert.equal(result.verification.status, recover ? "checked" : "rejected");
    assert.doesNotMatch(result.answer, /simmer|soft/i);
    assert.ok(result.sourceFacts.some(fact => fact.evidenceId === "S1" && fact.fact === "Boil rice until cooked."));
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM kitchen_state").get().n, 0);
  }
});

test("reviewed meaning help works with the model offline and source revocation still blocks it", async () => {
  const imported = await importOne(await draft(0, { instructions: ["Boil rice until cooked."] }));
  let calls = 0; globalThis.fetch = async () => { calls++; throw new Error("Model offline"); };
  const input = { query: "What does this instruction mean?", context: { recipeId: imported.catalogId, purpose: "cooking", stepEvidenceId: "S1" } };
  const response = await chefRoute.POST(chefRequest(input));
  const result = await response.json();
  assert.equal(response.status, 200); assert.equal(result.answerKind, "cooking_technique");
  assert.equal(result.answerStatus, "answered"); assert.match(result.answer, /large bubbles/);
  assert.equal(calls, 0); assert.equal(result.timings.generationMs, 0);
  db.exec("UPDATE recipe_sources SET approval_status='revoked'");
  const blockedResponse = await chefRoute.POST(chefRequest(input));
  const blocked = await blockedResponse.json();
  assert.equal(blockedResponse.status, 409); assert.equal(blocked.cookingTechniques, undefined);
});

test("an explicitly named source question gets the same verified context as a pinned question", async () => {
  const saved = await importOne(await draft());
  const contexts = []; mockChef(contexts, (answer) => ({ ...answer, answerStatus: "answered", sourceFacts: [{ recipeId: "R1", evidenceId: "S2" }] }));
  const result = await (await chefRoute.POST(chefRequest({ query: "For Test rice 0, what does the next source step say?" }))).json();
  assert.equal(result.resolvedContext.recipeId, saved.catalogId);
  assert.equal(result.verification.status, "checked"); assert.equal(contexts[0].dinnerContext.recipeId, saved.catalogId);
});

test("OpenAI fails closed if its verifier becomes unavailable after a successful preflight", async () => {
  const saved = await importOne(await draft());
  const previousKey = process.env.OPENAI_API_KEY; process.env.OPENAI_API_KEY = "test-only-not-a-real-key";
  let generationCalls = 0, verificationCalls = 0;
  try {
    globalThis.fetch = async (url, options) => {
      if (String(url).endsWith("/api/tags")) return Response.json({ models: [{ name: process.env.OLLAMA_CHAT_MODEL || chefSchema.DEFAULT_OLLAMA_CHAT_MODEL }] });
      if (String(url).endsWith("/responses")) {
        generationCalls++;
        return Response.json({ status: "completed", output_text: JSON.stringify({ answer: "Cook rice until tender.", answerStatus: "answered", sourceFacts: [{ recipeId: "R1", evidenceId: "S2" }], recommendations: [], chefChanges: [], warnings: [] }) });
      }
      assert.match(String(url), /^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/api\/chat$/);
      assert.equal(options.headers.authorization, undefined);
      verificationCalls++; return Response.json({}, { status: 503 });
    };
    const result = await (await chefRoute.POST(chefRequest({ provider: "openai", query: "Explain this source step.", context: { recipeId: saved.catalogId } }))).json();
    assert.equal(result.answerStatus, "unverified"); assert.equal(result.verification.status, "unavailable");
    assert.equal(generationCalls, 1); assert.equal(verificationCalls, 1); assert.deepEqual(result.sourceFacts, []);
  } finally { if (previousKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = previousKey; }
});

test("saved dinner quantities bypass providers and keep original source measures separate", async () => {
  const imported = await importOne(await draft(0, { ingredients: [{ name: "pasta", measure: "400 g" }, { name: "milk", measure: "100 ml" }] }));
  const recipe = (await store.listCatalogRecipes())[0].recipe;
  const meal = state.createPlannedMeal("2026-10-25", recipe); meal.servings = 2; meal.ingredientOverrides = { "1": "80 ml" };
  const savedState = { schemaVersion: 2, pantry: [], meals: { [meal.date]: meal }, shoppingChecked: {}, migratedLegacy: true };
  db.prepare("INSERT INTO kitchen_state VALUES (?, ?, ?, ?)").run("local-household", JSON.stringify(savedState), 5, "2026-10-25T12:00:00Z");
  const { chefMealHash, chefRecipeHash } = await load("chef-context");
  const context = { recipeId: imported.catalogId, mealDate: meal.date, mealId: meal.id, kitchenRevision: 5, mealHash: await chefMealHash(meal), recipeHash: await chefRecipeHash(recipe), purpose: "cooking", servings: 9 };
  const before = db.prepare("SELECT * FROM kitchen_state").get();
  let calls = 0; globalThis.fetch = async () => { calls++; throw new Error("offline"); };
  const response = await chefRoute.POST(chefRequest({ query: "How much pasta and milk do I need for this saved dinner?", context }));
  const answer = await response.json(); assert.equal(response.status, 200);
  assert.equal(answer.answerKind, "planning_quantities"); assert.equal(answer.answerStatus, "answered");
  assert.deepEqual(answer.planningFacts.map(row => [row.measure, row.basis]), [["200 g", "source_scaled"], ["80 ml", "saved_override"]]);
  assert.deepEqual(answer.sourceFacts.map(row => row.fact), ["400 g pasta", "100 ml milk"]);
  assert.equal(answer.resolvedContext.servings, 2); assert.equal(answer.timings.generationMs, 0); assert.equal(answer.timings.verificationMs, 0);
  assert.equal(answer.verification.status, "not_required"); assert.equal(calls, 0); assert.deepEqual(answer.recommendations, []);
  assert.deepEqual(db.prepare("SELECT * FROM kitchen_state").get(), before);
  assert.equal((await chefRoute.POST(chefRequest({ query: "How much pasta?", context: { ...context, kitchenRevision: 4 } }))).status, 409);
  db.exec("UPDATE recipe_sources SET allow_index_text=0");
  assert.equal((await chefRoute.POST(chefRequest({ query: "How much pasta?", context }))).status, 409); assert.equal(calls, 0);
});
test("unsupported factual replies cannot carry recommendations or changes", async () => {
  const imported = await importOne(await draft());
  mockChef([], answer => ({ ...answer, answerStatus: "unsupported", sourceFacts: [] }));
  const answer = await (await chefRoute.POST(chefRequest({ query: "How many calories?", context: { recipeId: imported.catalogId } }))).json();
  assert.equal(answer.answerStatus, "unsupported"); assert.deepEqual(answer.recommendations, []); assert.deepEqual(answer.chefChanges, []); assert.equal(answer.recipes.length, 1);
});

test("mixed saved-amount and cooking requests reach generation and verification intact", async () => {
  await importOne(await draft(0, { ingredients: [{ name: "pasta", measure: "400 g" }], instructions: ["Cook the pasta until tender, then drain it."] }));
  const recipe = (await store.listCatalogRecipes())[0].recipe;
  const meal = state.createPlannedMeal("2026-10-25", recipe); meal.servings = 2;
  db.prepare("INSERT INTO kitchen_state VALUES (?, ?, ?, ?)").run("local-household", JSON.stringify({ schemaVersion: 2, pantry: [], meals: { [meal.date]: meal }, shoppingChecked: {}, migratedLegacy: true }), 5, "2026-10-25T12:00:00Z");
  const before = db.prepare("SELECT * FROM kitchen_state").get();
  const contexts = []; mockChef(contexts, answer => ({ ...answer, answerStatus: "answered", answer: "Use 200 g pasta. Cook it until tender, then drain it.", sourceFacts: [{ recipeId: "R1", evidenceId: "I1" }, { recipeId: "R1", evidenceId: "S1" }], recommendations: [] }));
  for (const query of ["How much pasta do I need, and how do I cook it?", "How much pasta do I need\nand I want it tender and drained?"]) {
    const result = await (await chefRoute.POST(chefRequest({ query, context: { recipeId: recipe.id, mealDate: meal.date, mealId: meal.id, kitchenRevision: 5 } }))).json();
    assert.equal(result.generation, "ai"); assert.equal(result.answerKind, undefined); assert.equal(result.verification.status, "checked");
    assert.equal(contexts.at(-1).request, query); assert.equal(contexts.at(-1).savedDinnerAmounts[0].measure, "200 g");
    assert.ok(result.sourceFacts.some(fact => fact.evidenceId === "S1")); assert.match(result.answer, /drain/);
    assert.deepEqual(db.prepare("SELECT * FROM kitchen_state").get(), before);
  }
});

test("open-ended ingredient replacement requests allow labeled advice but preserve exclusions", async () => {
  const imported = await importOne(await draft(0, { ingredients: [{ name: "milk", measure: "100 ml" }] }));
  const original = (await store.listCatalogRecipes())[0].recipe;
  const contexts = []; mockChef(contexts, answer => ({ ...answer, answerStatus: "answered", chefChanges: [{ recipeId: "R1", change: "Consider oat milk in place of milk.", reason: "A proposed substitution; its flavor can differ from the source recipe." }] }));
  const input = { query: "How can I replace the milk?", context: { recipeId: imported.catalogId } };
  const result = await (await chefRoute.POST(chefRequest(input))).json();
  assert.equal(result.generation, "ai"); assert.equal(contexts[0].adaptationRequested, true); assert.equal(result.chefChanges.length, 1);
  assert.deepEqual(result.recipes[0], original); assert.deepEqual((await store.listCatalogRecipes())[0].recipe, original);
  const blocked = await (await chefRoute.POST(chefRequest({ ...input, profile: { allergies: ["milk"] } }))).json();
  assert.equal(blocked.outcome, "constraints_unsatisfied"); assert.deepEqual(blocked.chefChanges, []); assert.equal(contexts.length, 1);
});

test("unselected factual prose is verified while discovery prose is server-owned", async () => {
  await importOne(await draft());
  for (const query of ["Recommend Test rice 0", "Why does Test rice 0 need rinsing?"]) {
    mockChef([], answer => ({ ...answer, answer: "Rinsing makes rice manufacture chlorophyll.", recommendations: [{ recipeId: "R1", reason: "Rinsing makes rice manufacture chlorophyll." }], sourceFacts: [{ recipeId: "R1", evidenceId: "I1" }] }));
    const provider = globalThis.fetch; let checks = 0;
    globalThis.fetch = (url, options) => {
      const body = JSON.parse(options.body), content = body.messages?.[1]?.content;
      if (content?.startsWith('{"task":"verify_recipe_answer"')) {
        checks++; const context = JSON.parse(content);
        return Promise.resolve(Response.json({ message: { content: JSON.stringify({ sentences: context.sentences.map(claim => ({ id: claim.id, verdict: "unsupported", supportRefs: [] })) }) } }));
      }
      return provider(url, options);
    };
    const result = await (await chefRoute.POST(chefRequest({ query }))).json();
    const discovery = query.startsWith("Recommend");
    assert.equal(checks, 0, "Unsupported causal prose is rejected before model verification"); assert.equal(result.answerStatus, discovery ? "answered" : "unverified", query);
    if (!discovery) assert.equal(result.verification.reason, "unsupported_causal_claim");
    assert.equal(result.verification.status, discovery ? "not_required" : "rejected");
    assert.doesNotMatch(JSON.stringify([result.answer, result.recommendations, result.warnings]), /chlorophyll/);
    assert.ok(result.citations.length, "Original sources remain accessible after withholding an unpinned answer");
  }
});

test("generated clarification and unsupported statuses cannot expose unchecked prose", async () => {
  const imported = await importOne(await draft());
  for (const answerStatus of ["needs_clarification", "unsupported"]) {
    mockChef([], answer => ({ ...answer, answerStatus, answer: "Rinsing makes rice manufacture chlorophyll. Which pot do you use?", warnings: ["Chlorophyll grows during rinsing."], recommendations: [{ recipeId: "R1", reason: "Makes chlorophyll." }], sourceFacts: [{ recipeId: "R1", evidenceId: "I1" }] }));
    const result = await (await chefRoute.POST(chefRequest({ query: "Why rinse the rice?", context: { recipeId: imported.catalogId } }))).json();
    assert.equal(result.answerStatus, answerStatus); assert.doesNotMatch(JSON.stringify([result.answer, result.warnings, result.recommendations, result.chefChanges]), /chlorophyll/i);
    assert.ok(result.citations.length); assert.equal(result.recipes[0].id, imported.catalogId);
  }
});

test("component durations refuse whole-recipe timing before calling a provider", async () => {
  const imported = await importOne(await draft(0, { instructions: ["Whisk the sauce.", "It takes 5 minutes for the sauce to thicken.", "Bake the assembled dish for 30 minutes."] }));
  const contexts = []; mockChef(contexts);
  const result = await (await chefRoute.POST(chefRequest({ query: "What is the total recipe time?", context: { recipeId: imported.catalogId } }))).json();
  assert.equal(result.answerStatus, "unsupported"); assert.equal(result.generation, "catalog_fallback"); assert.equal(contexts.length, 0);
  assert.equal(result.timings.generationMs, 0); assert.equal(result.citations[0].recipeId, imported.catalogId);
});

test("timing corrections quote the selected original step instead of repeating mistaken values", async () => {
  const imported = await importOne(await draft(0, { instructions: ["Bake at 200°C for 30 minutes."] }));
  mockChef([], answer => ({ ...answer, answerStatus: "answered", answer: "Bake at 200°C for 30 minutes, not 250°C for 5 minutes.", sourceFacts: [{ recipeId: "R1", evidenceId: "S1" }] }));
  const result = await (await chefRoute.POST(chefRequest({ query: "I thought it baked at 250°C for 5 minutes. What does the source actually say?", context: { recipeId: imported.catalogId } }))).json();
  assert.equal(result.answerStatus, "answered"); assert.equal(result.verification.status, "checked");
  assert.equal(result.answer, "The source says: Bake at 200°C for 30 minutes.");
  assert.doesNotMatch(result.answer, /250|5 minutes/);
});


test("cloud factual and adaptation requests skip generation when the local verifier cannot run", async () => {
  const imported = await importOne(await draft());
  const oldKey = process.env.OPENAI_API_KEY, oldBase = process.env.OLLAMA_BASE_URL;
  process.env.OPENAI_API_KEY = "test-only-not-a-real-key";
  try {
    for (const state of ["offline", "model_missing", "remote"]) {
      process.env.OLLAMA_BASE_URL = state === "remote" ? "https://remote.invalid" : "http://127.0.0.1:11434";
      for (const query of ["Explain this source step.", "Can I substitute the rice?"]) {
        const calls = [];
        globalThis.fetch = async (url, options) => {
          calls.push(String(url));
          assert.equal(options.headers.authorization, undefined, "Verifier probe must not forward the OpenAI key");
          assert.ok(String(url).endsWith("/api/tags"), "Only a local capability probe may run");
          return Response.json(state === "model_missing" ? { models: [{ name: "different-model:latest" }] } : {}, { status: state === "offline" ? 503 : 200 });
        };
        const response = await chefRoute.POST(chefRequest({ provider: "openai", query, context: { recipeId: imported.catalogId } }));
        const result = await response.json();
        assert.equal(response.status, 200);
        assert.equal(result.generation, "catalog_fallback");
        assert.equal(result.answerStatus, "unverified");
        assert.equal(result.verification.reason, "preflight_unavailable");
        assert.match(result.answer, /did not request an AI answer/);
        assert.equal(result.timings.generationMs, 0);
        assert.equal(calls.length, state === "remote" ? 0 : 1);
      }
    }
  } finally {
    if (oldKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = oldKey;
    if (oldBase === undefined) delete process.env.OLLAMA_BASE_URL; else process.env.OLLAMA_BASE_URL = oldBase;
  }
});

test("cloud generation readiness reports its verifier dependency while missing embeddings remain optional", async () => {
  const old = Object.fromEntries(["OPENAI_API_KEY", "OLLAMA_CHAT_MODEL", "OLLAMA_EMBED_MODEL", "OLLAMA_BASE_URL"].map(key => [key, process.env[key]]));
  Object.assign(process.env, { OPENAI_API_KEY: "test-only-not-a-real-key", OLLAMA_CHAT_MODEL: "verify-model", OLLAMA_EMBED_MODEL: "embed-model", OLLAMA_BASE_URL: "http://127.0.0.1:11434" });
  try {
    for (const installed of [null, [], ["verify-model:other"], ["verify-model:latest"], ["verify-model:latest", "embed-model:latest"]]) {
      globalThis.fetch = async url => String(url).endsWith("/api/tags")
        ? Response.json({ models: (installed ?? []).map(name => ({ name })) }, { status: installed === null ? 503 : 200 })
        : Response.json({ id: "test-cloud-model" });
      const response = await healthRoute.GET(new Request("http://localhost/api/health?provider=openai&model=test-cloud-model"));
      const result = await response.json();
      const verificationReady = Boolean(installed?.includes("verify-model:latest"));
      assert.equal(response.status, verificationReady ? 200 : 503);
      assert.equal(result.ok, verificationReady);
      assert.equal(result.capabilities.generation.ready, true);
      assert.equal(result.capabilities.verification.ready, verificationReady);
      assert.equal(result.capabilities.verification.model, "verify-model");
      assert.equal(result.capabilities.embeddings.ready, Boolean(installed?.includes("embed-model:latest")));
      if (!verificationReady) assert.match(result.message, /verification is unavailable/);
    }
  } finally { for (const [key, value] of Object.entries(old)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } }
});

test("known source gaps remain deterministic with a cloud provider and every model offline", async () => {
  const imported = await importOne(await draft());
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error("offline"); };
  const result = await (await chefRoute.POST(chefRequest({ provider: "openai", query: "What is the total recipe time?", context: { recipeId: imported.catalogId } }))).json();
  assert.equal(result.answerStatus, "unsupported");
  assert.equal(result.verification.status, "not_required");
  assert.equal(calls, 0);
});

test("proposed substitutions cannot introduce active excluded ingredients or diets", async () => {
  const imported = await importOne(await draft(0, { ingredients: [{ name: "rice", measure: "1 cup" }, { name: "olive oil", measure: "1 tbsp" }] }));
  const original = (await store.listCatalogRecipes())[0].recipe;
  for (const [profile, change] of [
    [{ allergies: ["milk"] }, "Replace the oil with butter."],
    [{ allergies: ["egg"] }, "Replace the oil with mayonnaise."],
    [{ allergies: ["peanut"] }, "Add peanut butter."],
    [{ diet: "Vegan" }, "Replace the oil with ghee."],
    [{ diet: "Vegetarian" }, "Add chicken stock."],
  ]) {
    const contexts = []; mockChef(contexts, answer => ({ ...answer, answer: "Consider the proposed change below.", answerStatus: "answered", recommendations: [], chefChanges: [{ recipeId: "R1", change, reason: "A proposed substitution." }] }));
    const out = await (await chefRoute.POST(chefRequest({ query: "Could I replace the oil?", context: { recipeId: imported.catalogId }, profile }))).json();
    assert.equal(out.answerStatus, "unverified", change);
    assert.deepEqual(out.chefChanges, []); assert.equal(out.verification.reason, "exclusion_conflict");
    assert.match(out.answer, /withheld.*ingredient requirements/);
    assert.doesNotMatch(out.answer, /mayonnaise|ghee|chicken stock|peanut butter/);
    assert.deepEqual((await store.listCatalogRecipes())[0].recipe, original);
  }
  const contexts = []; mockChef(contexts, answer => ({ ...answer, chefChanges: [{ recipeId: "R1", change: "Use sunflower oil.", reason: "A proposed alternative." }] }));
  const allowed = await (await chefRoute.POST(chefRequest({ query: "Could I replace the oil?", context: { recipeId: imported.catalogId }, profile: { allergies: ["milk"] } }))).json();
  assert.equal(allowed.generation, "ai"); assert.equal(allowed.chefChanges.length, 1);
});

test("ingredient purpose and quantity requests stay factual and imperative help is not discovery", async () => {
  const imported = await importOne(await draft(0, { title: "Sugar Rice", ingredients: [{ name: "rice", measure: "1 cup" }, { name: "sugar", measure: "2 tsp" }], instructions: ["Use the sugar to coat the mold."] }));
  for (const query of ["What is the sugar used for?", "How much sugar does the recipe use?", "List the ingredients", "Tell me the ingredients", "Summarize the method", "For Sugar Rice, find the cooking instructions.", "Do not substitute any ingredients. Explain this recipe."]) {
    const contexts = []; mockChef(contexts, answer => ({ ...answer, answer: query.includes("much") ? "The source uses 2 tsp sugar." : "Use the sugar to coat the mold.", answerStatus: "answered", recommendations: [], sourceFacts: [{ recipeId: "R1", evidenceId: query.includes("much") ? "I2" : "S1" }] }));
    const out = await (await chefRoute.POST(chefRequest({ query, context: { recipeId: imported.catalogId } }))).json();
    assert.equal(out.answerStatus, "answered", query);
    if (query === "How much sugar does the recipe use?" || query === "What is the sugar used for?") {
      assert.equal(out.generation, "catalog_fallback"); assert.equal(contexts.length, 0);
      assert.match(out.answer, query.includes("much") ? /2 tsp sugar/ : /Use the sugar to coat the mold/); continue;
    }
    assert.equal(out.generation, "ai", query);
    assert.equal(contexts[0].responseTask, "factual_answer", query);
    assert.equal(contexts[0].adaptationRequested, false, query);
    assert.deepEqual(out.recommendations, []); assert.deepEqual(out.chefChanges, []);
    assert.doesNotMatch(out.answer, /nutrition|recipe choices/);
  }
});

test("canonical source notes are supplied, cited and verified without rewriting their facts", async () => {
  const notes = ["Total time: 35 minutes.", "Nutrition per serving: 250 calories, 12 g protein."];
  const imported = await importOne(await draft(0, { sourceNotes: notes }));
  for (const [query, evidenceId, answer] of [["What is the total time?", "N1", "The total time is 35 minutes."], ["How much protein is in one serving?", "N2", "One serving provides 12 g protein."]]) {
    const contexts = []; mockChef(contexts, result => ({ ...result, answer, answerStatus: "answered", recommendations: [], sourceFacts: [{ recipeId: "R1", evidenceId }] }));
    const out = await (await chefRoute.POST(chefRequest({ query, context: { recipeId: imported.catalogId } }))).json();
    assert.equal(out.generation, "ai"); assert.equal(out.answerStatus, "answered");
    assert.equal(out.sourceFacts[0].evidenceId, evidenceId); assert.equal(out.sourceFacts[0].fact, notes[Number(evidenceId.slice(1)) - 1]);
    assert.ok(contexts[0].retrievedRecipes[0].evidence.some(row => row.evidenceId === evidenceId));
    assert.equal(contexts[0].retrievedRecipes[0].evidenceIsComplete, true);
  }
});

test("step meaning retains the source prohibition and actions without generation", async () => {
  const direction = "Add cream. Heat thoroughly, but not to boiling.";
  const imported = await importOne(await draft(0, { instructions: [direction] }));
  const beforeCalls = modelCalls;
  const out = await (await chefRoute.POST(chefRequest({ query: "What does this step mean?", context: { purpose: "cooking", recipeId: imported.catalogId, stepEvidenceId: "S1" } }))).json();
  assert.equal(out.answerStatus, "answered"); assert.ok(out.answer.includes(direction));
  assert.doesNotMatch(out.answer, /Look for large bubbles/);
  assert.equal(out.sourceFacts[0].fact, direction);
  assert.equal(modelCalls, beforeCalls, "Deterministic step explanation needs no model");
});


test("source ingredient quotes preserve fractional amounts, purpose negation and ambiguity", async () => {
  const direction = "You do not want the sauce to be sweet, just not sour. Add sugar a little at a time.";
  const imported = await importOne(await draft(0, { ingredients: [{ name: "granulated sugar", measure: "1 ½ tsp" }], instructions: [direction] }));
  const beforeCalls = modelCalls;
  for (const query of ["How much sugar does the original recipe use?", "What is the sugar used for in this recipe?", "Why does the source tell me to add sugar?"]) {
    const out = await (await chefRoute.POST(chefRequest({ query, context: { recipeId: imported.catalogId, purpose: "cooking", stepEvidenceId: "S1" } }))).json();
    assert.equal(out.answerStatus, "answered"); assert.equal(out.generation, "catalog_fallback");
    assert.ok(out.answer.includes(query.startsWith("How") ? "1 ½ tsp granulated sugar" : direction));
  }
  assert.equal(modelCalls, beforeCalls);
  const unfocused = await (await chefRoute.POST(chefRequest({ query: "What is the sugar used for in this recipe?", context: { recipeId: imported.catalogId } }))).json();
  assert.equal(unfocused.answerStatus, "answered"); assert.ok(unfocused.answer.includes(direction));
  const helper = await load("chef-planning-answer");
  const recipe = (await store.listCatalogRecipes())[0].recipe;
  assert.equal(helper.originalIngredientAnswer({ ...recipe, ingredients: [{ name: "rice vinegar", measure: "1 tbsp" }] }, "How much rice does the original recipe use?"), undefined);
  assert.equal(helper.originalIngredientAnswer({ ...recipe, ingredients: [{ name: "brown sugar", measure: "1 tsp" }, { name: "white sugar", measure: "2 tsp" }] }, "How much sugar does the recipe use?"), undefined);
  assert.equal(helper.originalIngredientAnswer(recipe, "How much sugar does the original recipe use, and why?"), undefined);
  assert.equal(helper.originalIngredientAnswer(recipe, "Why add sugar?", { evidenceId: "S1", number: 1, text: "Add sugar." }), undefined);
  for (const query of ["Why do I rinse the rice, and why do I use sugar?", "Why rinse the rice; why add sugar?", "Why do I rinse rice and then add sugar?"]) {
    assert.equal(helper.originalIngredientAnswer(recipe, query, { evidenceId: "S1", number: 1, text: "Add sugar to balance the acidity." }), undefined, query);
  }
});

test("missing facts do not discard known parts of compound recipe questions", async () => {
  const imported = await importOne(await draft(0, { ingredients: [{ name: "pasta", measure: "400 g" }], instructions: ["Bake at 200°C for 30 minutes until firm."] }));
  const before = modelCalls;
  for (const [query, pattern, id] of [
    ["How many calories per serving, and how long does it bake?", /Bake at 200°C for 30 minutes/, "S1"],
    ["What is the total time, and how much pasta does the original recipe use?", /Original recipe ingredient: 400 g pasta/, "I1"],
  ]) {
    const result = await (await chefRoute.POST(chefRequest({ query, context: { recipeId: imported.catalogId } }))).json();
    assert.equal(result.answerStatus, "answered"); assert.match(result.answer, pattern); assert.match(result.answer, /does not (?:state|establish)/);
    assert.ok(result.sourceFacts.some(fact => fact.evidenceId === id));
  }
  assert.equal(modelCalls, before);
});

test("an offline Chef answers bake timing qualified by a foil covering", async () => {
  const instruction = "Bake, loosely covered with foil, for 25 minutes.";
  const recipe = await importOne(await draft(0, { instructions: [instruction] }));
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error("offline"); };
  const response = await chefRoute.POST(chefRequest({
    query: "How many calories per serving, and how long does it bake?",
    context: { recipeId: recipe.catalogId },
  }));
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.answerStatus, "answered");
  assert.ok(result.answer.includes(instruction));
  assert.match(result.answer, /does not state the requested nutrition information/i);
  assert.deepEqual(result.sourceFacts, [{ recipeId: recipe.catalogId, evidenceId: "S1", fact: instruction }]);
  assert.equal(calls, 0);
});

for (const instruction of ["Bake at 200°C, rest for 10 minutes.", "Bake at 200°C. Rest for 10 minutes."]) {
  for (const query of ["How long does it bake?", "How many calories per serving, and how long does it bake?"]) {
    test(`offline Chef distinguishes rest time from bake time for "${instruction}" and "${query}"`, async () => {
      const recipe = await importOne(await draft(0, { instructions: [instruction] }));
      let calls = 0;
      globalThis.fetch = async () => { calls++; throw new Error("offline"); };
      const response = await chefRoute.POST(chefRequest({ query, context: { recipeId: recipe.catalogId } }));
      assert.equal(response.status, 200);
      const result = await response.json();
      assert.equal(result.answerStatus, "unsupported");
      assert.match(result.answer, /(?:no |not |doesn['’]t ).*?(?:bak(?:e|ing) (?:time|duration)|how long to bake)|bak(?:e|ing) (?:time|duration).*?(?:unknown|unspecified|not |isn['’]t)/i);
      assert.match(result.answer, /rest(?:ing)?[^.!?\n]{0,30}10 minutes|10 minutes[^.!?\n]{0,35}rest/i);
      assert.doesNotMatch(result.answer, /\bbak(?:e|es|ing)(?: (?:it|the dish))?(?: at 200°C)? (?:for|takes) 10 minutes/i);
      if (query.includes("calories")) assert.match(result.answer, /does not state the requested nutrition information/i);
      assert.deepEqual(result.sourceFacts, [{ recipeId: recipe.catalogId, evidenceId: "S1", fact: instruction }]);
      assert.equal(calls, 0);
    });
  }
}

test("missing salt amount and flour tortillas receive honest ingredient-list answers", async () => {
  const imported = await importOne(await draft(0, { ingredients: [{ name: "Salt", measure: "" }, { name: "flour tortillas", measure: "8" }], instructions: ["Mix the salt into the filling."] }));
  const before = modelCalls;
  for (const query of ["How much salt should I use?", "How much flour does the original recipe use?"]) {
    const out = await (await chefRoute.POST(chefRequest({ query, context: { recipeId: imported.catalogId } }))).json();
    assert.equal(out.answerStatus, "unsupported"); assert.match(out.answer, /ingredient list/); assert.ok(out.sourceFacts.length);
    assert.doesNotMatch(out.answer, /Original recipe ingredient: 8/);
  }
  assert.equal(modelCalls, before);
});

test("provider or verification failure keeps already known parts of a compound question", async () => {
  const imported = await importOne(await draft(0, { ingredients: [{ name: "milk", measure: "200 ml" }], instructions: ["Add the milk."] }));
  for (const failure of ["malformed", "unsupported_cause"]) {
    mockChef([], out => failure === "malformed" ? { ...out, answer: 42 } : { ...out, answerStatus: "answered", answer: "Adding milk prevents crystallization.", recommendations: [], sourceFacts: [{ recipeId: "R1", evidenceId: "S1" }] });
    const result = await (await chefRoute.POST(chefRequest({ query: "How many calories per serving, and how much milk does the original recipe use, and why should I add the milk?", context: { recipeId: imported.catalogId } }))).json();
    assert.equal(result.answerStatus, failure === "malformed" ? "unsupported" : "unverified");
    assert.match(result.answer, /Original recipe ingredient: 200 ml milk/); assert.match(result.answer, /does not state.*nutrition/);
    assert.doesNotMatch(result.answer, /crystallization/); assert.ok(result.sourceFacts.some(fact => fact.evidenceId === "I1" && fact.fact === "200 ml milk"));
  }
});

test("an unsupported causal explanation cannot pass even when the model verifier agrees", async () => {
  const imported = await importOne(await draft(0, { ingredients: [{ name: "milk", measure: "1 cup" }], instructions: ["Heat thoroughly, but not to boiling."] }));
  const contexts = []; mockChef(contexts, out => ({ ...out, answerStatus: "answered", answer: "Avoid boiling the milk to prevent curdling.", recommendations: [], sourceFacts: [{ recipeId: "R1", evidenceId: "S1" }] }));
  const out = await (await chefRoute.POST(chefRequest({ query: "Explain how heating changes the milk in this step.", context: { recipeId: imported.catalogId, purpose: "cooking", stepEvidenceId: "S1" } }))).json();
  assert.equal(out.answerStatus, "unverified"); assert.equal(out.verification.reason, "unsupported_causal_claim");
  assert.doesNotMatch(JSON.stringify([out.answer, out.warnings, out.chefChanges]), /curdl/);
  assert.equal(out.sourceFacts[0].fact, "Heat thoroughly, but not to boiling.");
});

test("a requested vegan replacement may name the removed cheese", async () => {
  const imported = await importOne(await draft(0, { ingredients: [{ name: "rice", measure: "1 cup" }, { name: "cheese", measure: "100 g" }] }));
  const contexts = []; mockChef(contexts, out => ({ ...out, answer: "Consider the proposed change below.", answerStatus: "answered", recommendations: [], chefChanges: [{ recipeId: "R1", change: "Replace the cheese with tofu.", reason: "Tofu replaces the removed cheese; this is advisory." }] }));
  const out = await (await chefRoute.POST(chefRequest({ query: "Make this recipe vegan.", context: { recipeId: imported.catalogId } }))).json();
  assert.equal(out.generation, "ai"); assert.equal(out.answerStatus, "answered"); assert.equal(out.chefChanges[0].change, "Replace the cheese with tofu.");
});

test("saved amount plus addition step is answered with both final and source evidence", async () => {
  const imported = await importOne(await draft(0, { servings: 4, ingredients: [{ name: "pasta", measure: "400 g" }, { name: "milk", measure: "200 ml" }], instructions: ["Combine the eggs, milk, salt, and pepper in a mixing bowl."] }));
  const recipe = (await store.listCatalogRecipes())[0].recipe;
  const meal = state.createPlannedMeal("2026-11-01", recipe); meal.servings = 2; meal.ingredientOverrides = { "1": "80 ml" };
  const value = { schemaVersion: 2, pantry: [], meals: { [meal.date]: meal }, shoppingChecked: {}, migratedLegacy: true };
  db.prepare("INSERT OR REPLACE INTO kitchen_state VALUES (?, ?, ?, ?)").run("local-household", JSON.stringify(value), 5, "2026-11-01T12:00:00Z");
  const before = modelCalls;
  const out = await (await chefRoute.POST(chefRequest({ query: "How much milk do I need, and when should I add it?", context: { kitchenRevision: 5, recipeId: imported.catalogId, mealDate: meal.date, mealId: meal.id, today: meal.date } }))).json();
  assert.equal(out.answerStatus, "answered"); assert.match(out.answer, /80 ml/); assert.match(out.answer, /Combine the eggs, milk/);
  assert.deepEqual(new Set(out.sourceFacts.map(fact => fact.evidenceId)), new Set(["I2", "S1"]));
  assert.equal(out.planningFacts[0].basis, "saved_override"); assert.equal(out.planningFacts[0].measure, "80 ml");
  assert.equal(out.answerKind, undefined, "Mixed quantity/source prose must remain visible in the UI"); assert.equal(modelCalls, before);
});

test("ordinal followups choose the ordered previous recipe while it remains ambiguous", async () => {
  const a = await importOne(await draft(0)); const b = await importOne(await draft(1));
  const contexts = []; mockChef(contexts, out => ({ ...out, answerStatus: "answered", answer: "Cook rice until tender.", recommendations: [], sourceFacts: [{ recipeId: "R1", evidenceId: "S2" }] }));
  const context = { previousRecipeIds: [a.catalogId, b.catalogId] }, history = [{ role: "user", content: "Suggest two dinners." }, { role: "assistant", content: "Here are your choices." }];
  const second = await (await chefRoute.POST(chefRequest({ query: "What does the second recipe say to do?", context, history }))).json();
  assert.equal(second.resolvedContext.recipeId, b.catalogId); assert.equal(second.recipes.length, 1); assert.equal(second.answerStatus, "answered");
  const timed = await (await chefRoute.POST(chefRequest({ query: "How long does the first one take?", context, history }))).json();
  assert.equal(timed.resolvedContext.recipeId, a.catalogId); assert.equal(timed.answerStatus, "unsupported");
  assert.match(timed.answer, /does not establish a total recipe time/); assert.equal(timed.timings.generationMs, 0);
  const unclear = await (await chefRoute.POST(chefRequest({ query: "How long does it take?", context, history }))).json();
  assert.equal(unclear.answerStatus, "needs_clarification");
});

test("ingredient-list labels pass without permitting ingredient-backed nutrition tables", async () => {
  const imported = await importOne(await draft(0, { ingredients: [{ name: "sugar", measure: "50 g" }], instructions: ["Add the sugar."] }));
  for (const heading of ["Ingredients", "Nutrition", "Per serving"]) {
    mockChef([], out => ({ ...out, answerStatus: "answered", answer: `${heading}:\nSugar: 50 g.`, recommendations: [], sourceFacts: [{ recipeId: "R1", evidenceId: "I1" }] }));
    const result = await (await chefRoute.POST(chefRequest({ query: "List the ingredients.", context: { recipeId: imported.catalogId } }))).json();
    assert.equal(result.answerStatus, heading === "Ingredients" ? "answered" : "unverified", heading);
    if (heading === "Ingredients") assert.equal(result.verification.status, "checked");
    else assert.doesNotMatch(result.answer, /Sugar: 50 g/);
  }
});

test("sequencing words preserve verified cooking commands", async () => {
  const imported = await importOne(await draft(0, { instructions: ["Keep the sauce warm.", "Stop stirring."] }));
  for (const [step, answer] of [["S1", "Next, keep the sauce warm."], ["S2", "Now stop stirring."]]) {
    mockChef([], out => ({ ...out, answerStatus: "answered", answer, recommendations: [], sourceFacts: [{ recipeId: "R1", evidenceId: step }] }));
    const result = await (await chefRoute.POST(chefRequest({ query: "Which instruction applies to the sauce here?", context: { recipeId: imported.catalogId, purpose: "cooking", stepEvidenceId: step } }))).json();
    assert.equal(result.answerStatus, "answered", answer); assert.equal(result.answer, answer); assert.equal(result.verification.status, "checked");
  }
});

test("a negated edit request keeps an independent exclusion before Chef retrieval", async () => {
  const excluded = await importOne(await draft(0, { title: "Peanut Rice", ingredients: [{ name: "rice", measure: "100 g" }, { name: "peanuts", measure: "50 g" }] }));
  const allowed = await importOne(await draft(1, { title: "Plain Rice", ingredients: [{ name: "rice", measure: "100 g" }] }));
  const contexts = []; mockChef(contexts);
  const result = await (await chefRoute.POST(chefRequest({ query: "Do not suggest substitutions and avoid peanuts. Recommend rice." }))).json();
  assert.equal(result.answerStatus, "answered"); assert.ok(result.recipes.some(recipe => recipe.id === allowed.catalogId));
  assert.ok(!result.recipes.some(recipe => recipe.id === excluded.catalogId));
  assert.ok(contexts.length); assert.ok(contexts.every(context => context.retrievedRecipes.every(recipe => recipe.title !== "Peanut Rice")));
});

test("a proposed vegan change cannot hide retained dairy in a removal tail", async () => {
  const imported = await importOne(await draft(0, { ingredients: [{ name: "rice", measure: "100 g" }, { name: "cheese", measure: "50 g" }, { name: "butter", measure: "20 g" }] }));
  for (const change of ["Use tofu instead of cheese, leaving the butter unchanged.", "Omit cheese except parmesan."]) {
    mockChef([], out => ({ ...out, answerStatus: "answered", answer: "Consider this change.", recommendations: [], chefChanges: [{ recipeId: "R1", change, reason: "Proposed adaptation." }] }));
    const result = await (await chefRoute.POST(chefRequest({ query: "Make this recipe vegan.", context: { recipeId: imported.catalogId } }))).json();
    assert.equal(result.answerStatus, "unverified", change); assert.equal(result.verification.reason, "exclusion_conflict"); assert.deepEqual(result.chefChanges, []);
  }
});

test("hosted search and Chef retain saved exclusions, isolate source scope, and make no model or live-source calls", async () => {
  await importOne(await draft(0, { title: "Plain Rice", ingredients: [{ name: "rice", measure: "200 g" }] }));
  await importOne(await draft(1, { title: "Peanut Rice", ingredients: [{ name: "rice", measure: "200 g" }, { name: "peanut", measure: "50 g" }] }));
  await importOne(await draft(2, { title: "Chicken Rice", ingredients: [{ name: "rice", measure: "200 g" }, { name: "chicken", measure: "200 g" }] }));
  await store.upsertApprovedRecipeSource({ id: "local-only", name: "Local-only source", url: "https://example.test/", licenseId: "MIT", permissionBasis: "Original synthetic fixture", approvalStatus: "approved", approvedBy: "Test", allowDisplay: true, allowCache: true, allowIndexText: true, allowEmbed: true });
  const localRecipe = { ...(await store.listCatalogRecipes())[0].recipe, id: "local-only-rice", title: "Private Local Rice" };
  const privateRecord = await store.upsertCatalogRecipe({ sourceId: "local-only", recipe: localRecipe, contentHash: await embeddings.recipeEmbeddingContentHash(localRecipe), searchText: "Private Local Rice" });
  const authz = await load("household");
  const at = new Date().toISOString(), secret = "isolated-catalog-session-signing-secret-38c4a"; // gitleaks:allow -- synthetic signing key for disposable test sessions only.
  db.prepare("INSERT INTO user(id,name,email,emailVerified,createdAt,updatedAt) VALUES(?,?,?,?,?,?)").run("hosted-reader", "Reader", "reader@example.test", 1, at, at);
  db.prepare("INSERT INTO session(id,userId,token,expiresAt,createdAt,updatedAt) VALUES(?,?,?,?,?,?)").run("reader-session", "hosted-reader", "reader-token", new Date(Date.now() + 86400000).toISOString(), at, at);
  db.prepare("INSERT INTO organization(id,name,slug,createdAt) VALUES(?,?,?,?)").run("reader-home", "Reader home", "reader-home", at);
  db.prepare("INSERT INTO household_settings(organizationId,timezone) VALUES(?,?)").run("reader-home", "UTC");
  db.prepare("INSERT INTO member(id,organizationId,userId,role,createdAt) VALUES(?,?,?,?,?)").run("reader-membership", "reader-home", "hosted-reader", "owner", at);
  const signature = createHmac("sha256", secret).update("reader-token").digest("base64");
  const headers = { cookie: `__Secure-better-auth.session_token=${encodeURIComponent(`reader-token.${signature}`)}`, origin: "https://chef.test", "content-type": "application/json", "x-rag-chef-actor": "hosted-reader", "x-rag-chef-household": "reader-home" };
  const hostedRequest = (path, body) => new Request(`https://chef.test${path}`, { headers, ...(body ? { method: "POST", body: JSON.stringify(body) } : {}) });
  workerBindings = { ...env, RAG_CHEF_HOSTED: "1", BETTER_AUTH_URL: "https://chef.test", BETTER_AUTH_SECRET: secret, GOOGLE_CLIENT_ID: "isolated-client", GOOGLE_CLIENT_SECRET: "isolated-secret", HOSTED_RECIPE_SOURCE_IDS: "wikibooks" };
  authz.configureHouseholdRuntime(workerBindings);
  const networkCalls = [];
  globalThis.fetch = async url => { networkCalls.push(String(url)); throw new Error("Hosted phase one must not contact any provider or live recipe source"); };
  try {
    const context = await authz.requireHousehold(hostedRequest("/api/kitchen"));
    await kitchen.saveKitchenDocument(0, { schemaVersion: 2, pantry: [], meals: {}, shoppingChecked: {}, migratedLegacy: true,
      cookingProfile: { version: 1, allergies: ["peanut"], diet: "Vegan", dislikes: [], skillLevel: "Confident beginner", budget: "Medium", equipment: ["Stovetop"] } }, context);
    const catalog = await catalogRoute.GET(hostedRequest("/api/recipes/catalog"));
    assert.equal(catalog.status, 200);
    assert.ok(!(await catalog.json()).recipes.some(recipe => recipe.title === "Private Local Rice"));
    assert.deepEqual(await store.listCatalogRecipes(1000, { recipeId: privateRecord.catalogId }), []);
    const searchResponse = await searchRoute.GET(hostedRequest("/api/recipes?q=rice&equipment=Oven"));
    assert.equal(searchResponse.status, 200);
    assert.deepEqual((await searchResponse.json()).recipes.map(recipe => recipe.title), ["Plain Rice"]);
    for (const provider of ["ollama", "openai"]) {
      const response = await chefRoute.POST(hostedRequest("/api/chef", { query: "Suggest rice for dinner", pantry: ["peanut"], provider, profile: { allergies: [], diet: "No restriction", equipment: ["Oven"] } }));
      assert.equal(response.status, 200);
      const answer = await response.json();
      assert.deepEqual(answer.recipes.map(recipe => recipe.title), ["Plain Rice"]);
      assert.notEqual(answer.generation, "ai");
    }
    const health = await healthRoute.GET(hostedRequest("/api/health?provider=openai"));
    assert.equal(health.status, 503);
    assert.equal((await health.json()).capabilities.generation.ready, false);
    assert.deepEqual(networkCalls, []);
  } finally {
    workerBindings = env;
    authz.configureHouseholdRuntime(env);
    db.exec("DELETE FROM organization WHERE id='reader-home'; DELETE FROM user WHERE id='hosted-reader';");
  }
});
