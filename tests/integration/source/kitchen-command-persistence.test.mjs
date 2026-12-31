import { attachKitchenBinding } from "../../support/kitchen-binding.mjs";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { createHmac } from "node:crypto";
import { fixtureSql } from "../../../tools/testing/fixtures.mjs";
import { attachCatalogReadBinding } from "../../support/catalog-binding.mjs";
import { createSourceLoader } from "../../../tools/testing/load-source.mjs";

const database = new DatabaseSync(":memory:");
database.exec("PRAGMA foreign_keys=ON");
for (const name of (await readdir(new URL("../../../drizzle/", import.meta.url))).filter(name => name.endsWith(".sql")).sort()) {
  database.exec(await readFile(new URL(`../../../drizzle/${name}`, import.meta.url), "utf8"));
}
const queries = [];
let beforeStatement;
const binding = {
  prepare(sql) {
    queries.push(sql);
    let values = [];
    const executeAll = () => {
      beforeStatement?.(sql);
      const results = database.prepare(sql).all(...values);
      return { success: true, results, meta: { changes: database.prepare("SELECT changes() AS n").get().n } };
    };
    return {
      bind(...args) { values = args; return this; }, executeAll,
      async first() { await Promise.resolve(); beforeStatement?.(sql); return database.prepare(sql).get(...values) ?? null; },
      async all() { return executeAll(); },
      async run() { return executeAll(); },
    };
  },
  async batch(statements) {
    // D1 batches execute as one atomic transaction. Keep the actual SQLite
    // statements synchronous so parallel requests cannot nest transactions.
    await Promise.resolve();
    database.exec("BEGIN");
    try { const results = statements.map(statement => statement.executeAll()); database.exec("COMMIT"); return results; }
    catch (error) { database.exec("ROLLBACK"); throw error; }
  },
  async exec(sql) { database.exec(sql); return { count: 1, duration: 0 }; },
};
const loaders = [];
async function runtime() {
  const sources = await createSourceLoader({ name: "command-persistence", externals: { "cloudflare:workers": "export const env = {};" } });
  loaders.push(sources);
  const { env } = await sources.import("cloudflare:workers"); env.DB = binding;
  const household = await sources.import("app/lib/household.ts"); household.configureHouseholdRuntime(env);
  const service = await sources.import("app/lib/kitchen-service.ts");
  const route = await sources.import("app/api/kitchen/commands/route.ts");
  let settings = env;
  await attachKitchenBinding(sources, env, { bindings: () => settings });
  function configure(settingsForRequest) {
    settings = settingsForRequest;
    household.configureHouseholdRuntime(settings);
  }
  return { household, service, route, sources, env, configure };
}
const app = await runtime();
const secret = "isolated-command-ledger-auth-secret-2b671369"; // gitleaks:allow -- synthetic signing key for disposable test sessions only.
const hostedSettings = { DB: binding, RAG_CHEF_HOSTED: "1", BETTER_AUTH_URL: "https://chef.test", BETTER_AUTH_SECRET: secret, GOOGLE_CLIENT_ID: "isolated-client", GOOGLE_CLIENT_SECRET: "isolated-secret" };
const baseState = () => ({ schemaVersion: 2, pantry: [], meals: {}, shoppingChecked: {}, migratedLegacy: true });
const add = (commandId = "add-rice", expectedRevision = 0, overrides = {}) => ({ type: "AddPantryBatches", commandId, expectedRevision, batches: [{ id: "rice", name: "rice", measure: "1 kg" }], ...overrides });
function request(command, { user, home = "home-a", headers = {}, raw } = {}) {
  const token = `token-${user}`, signature = createHmac("sha256", secret).update(token).digest("base64");
  return new Request(`${user ? "https://chef.test" : "http://localhost"}/api/kitchen/commands`, { method: "POST", headers: {
    "content-type": "application/json", ...(user ? { origin: "https://chef.test", cookie: `__Secure-better-auth.session_token=${encodeURIComponent(`${token}.${signature}`)}`, "x-rag-chef-actor": user, "x-rag-chef-household": home } : {}), ...headers,
  }, body: raw ?? JSON.stringify(command) });
}
async function post(command, options, target = app) {
  const response = await target.route.POST(request(command, options));
  assert.equal(response.headers.get("cache-control"), "no-store");
  return { status: response.status, body: await response.json() };
}
async function saved(target = app, context) { return target.service.kitchenService.read(context); }
function seedHosted() {
  const at = new Date().toISOString(), expiry = new Date(Date.now() + 86_400_000).toISOString();
  for (const user of ["owner", "member", "other"]) {
    database.prepare("INSERT INTO user(id,name,email,emailVerified,createdAt,updatedAt) VALUES(?,?,?,?,?,?)").run(user, user, `${user}@example.test`, 1, at, at);
    database.prepare("INSERT INTO session(id,userId,token,expiresAt,createdAt,updatedAt) VALUES(?,?,?,?,?,?)").run(`session-${user}`, user, `token-${user}`, expiry, at, at);
  }
  for (const [home, members] of [["home-a", [["owner", "owner"], ["member", "member"]]], ["home-b", [["other", "owner"]]]]) {
    database.prepare("INSERT INTO organization(id,name,slug,createdAt) VALUES(?,?,?,?)").run(home, home, home, at);
    database.prepare("INSERT INTO household_settings(organizationId,timezone) VALUES(?,?)").run(home, "UTC");
    for (const [user, role] of members) database.prepare("INSERT INTO member(id,organizationId,userId,role,createdAt) VALUES(?,?,?,?,?)").run(`member-${user}`, home, user, role, at);
  }
  app.configure(hostedSettings);
}
beforeEach(() => {
  beforeStatement = undefined;
  database.exec("DELETE FROM organization; DELETE FROM user; DELETE FROM kitchen_state; DELETE FROM verification;");
  // The ledger is a separate aggregate for local kitchens as well.
  const ledger = database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='kitchen_command_receipt'").get();
  if (ledger) database.exec("DELETE FROM kitchen_command_receipt");
  queries.length = 0;
  app.configure({ DB: binding });
});
after(async () => { database.close(); for (const sources of loaders) await sources.dispose(); });

test("command transport rejects malformed, oversized, and unknown-field input before accessing kitchen storage", async () => {
  const invalid = [null, [], {}, { ...add(), extra: true }, { ...add(), expectedRevision: -1 }, { ...add(), expectedRevision: 1.5 },
    { ...add(), commandId: "" }, { ...add(), type: "Unknown" }, { ...add(), batches: [{ id: "rice", name: "rice", measure: "1 kg", extra: true }] }];
  for (const value of invalid) {
    const result = await post(value);
    assert.equal(result.status, 400, JSON.stringify(value)); assert.equal(result.body.error.code, "INVALID_COMMAND");
  }
  for (const raw of ["", "{invalid", new Uint8Array([0xc3, 0x28])]) assert.equal((await post(undefined, { raw })).status, 400);
  const unsupported = await post(add(), { headers: { "content-type": "text/plain" } });
  assert.equal(unsupported.status, 415); assert.equal(unsupported.body.error.code, "INVALID_CONTENT_TYPE");
  for (const options of [{ headers: { "content-length": "2000001" } }, { raw: "x".repeat(2_000_001) }, { raw: "é".repeat(1_000_001) }]) {
    const result = await post(add(), options); assert.equal(result.status, 413); assert.equal(result.body.error.code, "COMMAND_TOO_LARGE");
  }
  assert.deepEqual(queries, [], "invalid commands never read kitchen state or receipts");
});

test("exact retries replay the original result after later writes and a recreated runtime", async () => {
  const command = add();
  const first = await post(command); assert.equal(first.status, 200); assert.equal(first.body.applied, true); assert.equal(first.body.replayed, false);
  const later = await post(add("later-beans", 1, { batches: [{ id: "beans", name: "beans", measure: "2 kg" }] })); assert.equal(later.status, 200);
  const restarted = await runtime();
  const reordered = { batches: [{ measure: "1 kg", name: "rice", id: "rice" }], expectedRevision: 0, commandId: command.commandId, type: command.type };
  const retry = await post(reordered, undefined, restarted);
  assert.equal(retry.status, 200); assert.deepEqual(retry.body, { ...first.body, replayed: true });
  assert.deepEqual(await saved(restarted), later.body.document);
  assert.equal((await saved(restarted)).state.pantry.length, 2);
});

for (const mode of ["local", "household"]) test(`a ${mode} kitchen persists a citrus choice and its reversible cooking receipt`, async () => {
  if (mode === "household") seedHosted();
  const options = mode === "household" ? { user: "member" } : undefined;
  const { createPlannedMeal } = await loaders[0].import("app/lib/kitchen-state.ts");
  const { allocateMealStock } = await loaders[0].import("app/lib/quantities.ts");
  const { plannedDinnerFingerprint } = await loaders[0].import("app/lib/cooking-session.ts");
  const today = "2026-11-23", fruit = { id: "fruit", name: "lemons", measure: "1" };
  const meal = createPlannedMeal(today, { id: "zest", title: "Citrus toast", image: null, category: "Dinner", cuisine: "", tags: [],
    ingredients: [{ name: "lemon zest", measure: "1 tsp" }], instructions: ["Grate the zest."],
    source: { name: "Local starter", url: "#source-note" }, sourceUrl: "#source-note" });
  const base = { date: today, expectedMealId: meal.id };
  const send = async command => {
    const result = await post(command, options);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.ok(result.body.applied);
    return result.body;
  };
  await send(add("save-lemons", 0, { batches: [fruit] }));
  await send({ type: "PlaceDinner", meal, expectedMealId: null, commandId: "save-dinner", expectedRevision: 1 });
  const [{ basis }] = allocateMealStock(meal, [fruit], today).citrusReviews;
  const response = await send({ ...base, type: "SetDinnerCitrusChoice", fruit: "lemon", basis, count: 1, today, commandId: "review", expectedRevision: 2 });
  const chosen = response.document.state.meals[today];
  assert.deepEqual(chosen.citrusChoices, [{ fruit: "lemon", basis, count: 1 }]);
  const complete = { ...base, type: "CompleteDinner", deductStock: true, today, occurredAt: today + "T12:00:00.000Z",
    expectedFingerprint: plannedDinnerFingerprint(chosen), commandId: "complete", expectedRevision: 3 };
  const cooked = await send(complete);
  assert.deepEqual(cooked.document.state.pantry, [{ ...fruit, zestedCount: 1 }]);
  assert.deepEqual((await send(complete)).document, cooked.document);
  const undone = await send({ ...base, type: "UndoDinner", expectedCompletionId: "complete", commandId: "undo", expectedRevision: 4 });
  assert.deepEqual(undone.document.state.pantry, [fruit]);
  assert.deepEqual(undone.document.state.meals[today], chosen);
});

for (const deductStock of [true, false]) test(`a saved cooking receipt tracks Shopping through purchase and Undo (deduct ${deductStock})`, async () => {
  const { createPlannedMeal } = await app.sources.import("app/lib/kitchen-state.ts");
  const { plannedDinnerFingerprint } = await app.sources.import("app/lib/cooking-session.ts");
  const { cookingReceipt } = await app.sources.import("app/lib/cooking-receipt.ts");
  const { shoppingForWeek } = await app.sources.import("app/lib/shopping-purchases.ts");
  const today = "2026-11-23", tomorrow = "2026-11-24", occurredAt = today + "T12:00:00.000Z";
  const recipe = { id: "rice", title: "Tomato Rice", image: null, category: "Dinner", cuisine: "", tags: [],
    ingredients: [{ name: "rice", measure: "200 g" }], instructions: ["Cook the rice."],
    source: { name: "Synthetic", url: "https://example.test/rice" }, sourceUrl: "https://example.test/rice" };
  const first = createPlannedMeal(today, recipe);
  const second = createPlannedMeal(tomorrow, { ...recipe, id: "bowl", title: "Rice Bowl" });
  const initial = await app.service.kitchenService.save(0, { ...baseState(), meals: { [today]: first, [tomorrow]: second },
    pantry: [{ id: "stock", name: "rice", measure: "300 g" }] });
  let current = initial;
  async function send(command) {
    const response = await post({ ...command, expectedRevision: current.revision });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.applied, true);
    current = await saved();
    assert.deepEqual(current, response.body.document);
  }
  const target = { date: today, expectedMealId: first.id };
  const complete = { ...target, type: "CompleteDinner", commandId: "complete", today, occurredAt, deductStock,
    expectedFingerprint: plannedDinnerFingerprint(first) };
  const rejected = await post({ ...complete, expectedRevision: 0 });
  assert.equal(rejected.status, 409);
  await send(complete);
  const cooked = current.state.meals[today];
  assert.equal(cookingReceipt(rejected.body.current.state, cooked, today), null);
  assert.equal(cookingReceipt(null, cooked, today), null);
  const snapshot = structuredClone(current);
  const receipt = cookingReceipt(current.state, cooked, today);
  assert.deepEqual(receipt.next.meal, second);
  assert.deepEqual(receipt.next.recorded, [{ name: "rice", measure: deductStock ? "100 g" : "300 g" }]);
  assert.deepEqual(receipt.next.dinner.map(row => row.measure), deductStock ? ["100 g"] : []);
  assert.deepEqual(receipt.next.weekly, shoppingForWeek(current.state, today, today));
  assert.deepEqual(receipt.next.weekly.map(row => row.measure), deductStock ? ["100 g"] : []);
  assert.deepEqual(current, snapshot);
  assert.deepEqual(await saved(), snapshot);

  if (deductStock) {
    const [{ key }] = receipt.next.weekly;
    await send({ type: "SetShoppingBought", key, bought: true, commandId: "check" });
    assert.deepEqual(cookingReceipt(current.state, cooked, today).next.dinner, receipt.next.dinner);
    await send({ type: "RecordPurchase", week: today, today, occurredAt, commandId: "purchase",
      drafts: [{ key, cycleId: "check", name: "rice", measure: "100 g", pantryId: "new-stock" }] });
    const bought = cookingReceipt(current.state, cooked, today);
    assert.deepEqual(bought.next.recorded, [{ name: "rice", measure: "200 g" }]);
    assert.deepEqual(bought.next.dinner, []);
    assert.deepEqual(bought.next.weekly, []);
  }
  const purchases = current.state.shoppingPurchases;
  await send({ ...target, type: "UndoDinner", expectedCompletionId: cooked.completion.id, commandId: "undo" });
  assert.equal(cookingReceipt(current.state, cooked, today), null);
  assert.deepEqual(current.state.shoppingPurchases, purchases);
  assert.deepEqual(current.state.pantry, [...initial.state.pantry, ...(purchases ?? []).map(p => p.items[0].pantry)]);
  assert.deepEqual(shoppingForWeek(current.state, today, today).map(row => row.measure), deductStock ? [] : ["100 g"]);
});

for (const mode of ["local", "household"]) test(`a ${mode} kitchen persists a source-line chickpea choice and rejects an old form review`, async () => {
  if (mode === "household") seedHosted();
  const options = mode === "household" ? { user: "member" } : undefined;
  const { createPlannedMeal } = await loaders[0].import("app/lib/kitchen-state.ts");
  const { dinnerChickpeaReviews } = await loaders[0].import("app/lib/quantities.ts");
  const date = "2026-11-23", sourceName = "150 g of dry or 500 g of cooked chickpeas";
  const meal = createPlannedMeal(date, { id: "stew", title: "Chickpea Stew", image: null, category: "Dinner", cuisine: "", tags: [], servings: 6,
    ingredients: [{ name: sourceName, measure: "" }], instructions: ["Cook the stew."],
    source: { name: "Fixture", url: "https://example.test/stew" }, sourceUrl: "https://example.test/stew" });
  const placed = await post({ type: "PlaceDinner", meal, expectedMealId: null, commandId: "place", expectedRevision: 0 }, options);
  assert.equal(placed.body.applied, true, JSON.stringify(placed.body));
  const choose = { type: "SetDinnerChickpeaChoice", date, expectedMealId: meal.id, ingredientIndex: 0, form: "dry",
    expectedBasis: dinnerChickpeaReviews(meal)[0].basis, commandId: "choose", expectedRevision: 1 };
  const saved = await post(choose, options);
  assert.equal(saved.body.applied, true);
  assert.deepEqual(saved.body.document.state.meals[date].chickpeaChoices, [{ ingredientIndex: 0, sourceName, form: "dry" }]);
  assert.deepEqual((await post(choose, options)).body.document, saved.body.document, "an exact retry returns the original receipt");
  const stale = await post({ ...choose, form: "cooked", commandId: "old-modal", expectedRevision: 2 }, options);
  assert.equal(stale.body.applied, false);
  assert.deepEqual(stale.body.document.state.meals[date], saved.body.document.state.meals[date]);
});

test("one command ID cannot be reused with a changed payload or expected revision", async () => {
  const first = await post(add()); assert.equal(first.status, 200);
  for (const command of [add("add-rice", 0, { batches: [{ id: "rice", name: "rice", measure: "2 kg" }] }), add("add-rice", 1)]) {
    const result = await post(command); assert.equal(result.status, 409); assert.equal(result.body.error.code, "COMMAND_ID_REUSED");
  }
  assert.deepEqual(await saved(), first.body.document);
});

test("simultaneous duplicate commands apply once while different IDs compete by revision", async () => {
  const duplicates = await Promise.all([post(add()), post(add())]);
  assert.deepEqual(duplicates.map(result => result.status), [200, 200]);
  assert.equal(duplicates.filter(result => result.body.replayed).length, 1);
  assert.equal((await saved()).revision, 1); assert.equal((await saved()).state.pantry.length, 1);
  const rivals = await Promise.all([
    post(add("beans", 1, { batches: [{ id: "beans", name: "beans", measure: "1 kg" }] })),
    post(add("onion", 1, { batches: [{ id: "onion", name: "onion", measure: "2" }] })),
  ]);
  assert.deepEqual(rivals.map(result => result.status).sort(), [200, 409]);
  assert.equal(rivals.find(result => result.status === 409).body.error.code, "REVISION_CONFLICT");
  assert.equal((await saved()).revision, 2); assert.equal((await saved()).state.pantry.length, 2);
});

test("concurrent conflicting payloads sharing an ID leave only the winning command effect", async () => {
  const results = await Promise.all([post(add()), post(add("add-rice", 0, { batches: [{ id: "beans", name: "beans", measure: "2 kg" }] }))]);
  assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
  assert.equal(results.find(result => result.status === 409).body.error.code, "COMMAND_ID_REUSED");
  assert.deepEqual(await saved(), results.find(result => result.status === 200).body.document);
  assert.equal((await saved()).state.pantry.length, 1);
  assert.equal(database.prepare("SELECT count(*) AS n FROM kitchen_command_receipt").get().n, 1);
});

test("a no-op on an empty kitchen records its null original document without creating state", async () => {
  const command = { type: "RemovePantryBatch", commandId: "empty-noop", expectedRevision: 0, snapshot: add().batches[0] };
  const first = await post(command); assert.equal(first.status, 200); assert.equal(first.body.applied, false);
  assert.deepEqual(first.body.document, { revision: 0, state: null, updatedAt: null });
  assert.equal(database.prepare("SELECT count(*) AS n FROM kitchen_state").get().n, 0);
  const later = await post(add()); assert.equal(later.status, 200);
  assert.deepEqual((await post(command)).body, { ...first.body, replayed: true });
  assert.deepEqual(await saved(), later.body.document);
});

test("semantic no-op retries retain their original document after later stock changes", async () => {
  const seeded = await app.service.kitchenService.save(0, { ...baseState(), pantry: [{ id: "rice", name: "rice", measure: "1 kg" }] });
  const command = { type: "ReplacePantryBatch", commandId: "nothing-changed", expectedRevision: seeded.revision,
    snapshot: { id: "rice", name: "rice", measure: "1 kg" }, replacement: { id: "rice", name: "rice", measure: "1 kg" } };
  const first = await post(command); assert.equal(first.status, 200); assert.equal(first.body.applied, false);
  const changed = await app.service.kitchenService.save(seeded.revision, { ...seeded.state, pantry: [{ id: "rice", name: "rice", measure: "500 g" }] });
  const retry = await post(command); assert.equal(retry.status, 200); assert.deepEqual(retry.body, { ...first.body, replayed: true });
  assert.deepEqual(await saved(), changed);
});

for (const edit of ["none", "other ingredient", "rice stocktake"]) test(`hosted purchase replay after reload preserves the current count (${edit})`, async () => {
  seedHosted();
  const owner = { user: "owner" }, member = { user: "member" };
  const context = await app.household.requireHousehold(request(add(), owner));
  const { createPlannedMeal } = await app.sources.import("app/lib/kitchen-state.ts");
  const { setShoppingItemBought, shoppingForWeek } = await app.sources.import("app/lib/shopping-purchases.ts");
  const { parseCachedKitchen } = await app.sources.import("app/lib/kitchen-recovery.ts");
  const { appendKitchenCommand, prepareKitchenWrite, projectKitchenWrites } = await app.sources.import("app/lib/kitchen-write-queue.ts");
  const { purchaseInQueue, purchaseRecoveryFor, recoveredPurchase } = await app.sources.import("app/lib/purchase-recovery.ts");
  const today = "2026-11-23";
  const rice = createPlannedMeal(today, { id: "rice", title: "Rice Bowl", image: null, category: "Dinner", cuisine: "", tags: [],
    ingredients: [{ name: "rice", measure: "300 g" }], instructions: ["Cook the rice."],
    source: { name: "Synthetic", url: "https://example.test/rice" }, sourceUrl: "https://example.test/rice" });
  const state = { ...baseState(), meals: { [today]: rice }, pantry: [{ id: "initial", name: "rice", measure: "200 g" }] };
  const [{ key }] = shoppingForWeek(state, today, today);
  const initial = await app.service.kitchenService.save(0, setShoppingItemBought(state, key, true, "check"), context);
  const command = { type: "RecordPurchase", commandId: "purchase", expectedRevision: initial.revision,
    today, week: today, occurredAt: today + "T12:00:00.000Z",
    drafts: [{ key, cycleId: "check", name: "rice", measure: "100 g", pantryId: "new-rice" }] };
  const queue = appendKitchenCommand([], command);
  const draft = JSON.stringify({ dirty: true, revision: initial.revision, state: projectKitchenWrites(initial, queue, true),
    writeQueue: { version: 1, writes: [prepareKitchenWrite(queue[0], initial.revision)] } });
  // Commit without passing the response to the client. A member may edit the kitchen before it reconnects.
  assert.equal((await post(command, owner)).status, 200);
  const committed = await saved(app, context);
  assert.equal(committed.revision, initial.revision + 1);
  assert.deepEqual(committed.state.pantry.map(stock => stock.measure), ["200 g", "100 g"]);
  if (edit === "rice stocktake") {
    const snapshot = committed.state.pantry[1];
    const corrected = await post({ type: "ReplacePantryBatch", expectedRevision: committed.revision, commandId: "stocktake",
      snapshot, replacement: { ...snapshot, measure: "60 g" } }, member);
    assert.equal(corrected.body.applied, true);
  } else if (edit === "other ingredient") {
    const beans = await post(add("beans", committed.revision, { batches: [{ id: "beans", name: "beans", measure: "1 kg" }] }), member);
    assert.equal(beans.body.applied, true);
  }

  const current = await saved(app, context);
  const writes = parseCachedKitchen(draft).writeQueue.writes;
  const pending = purchaseInQueue(writes);
  const expected = { commandId: "purchase", status: "pending", replayed: false, items: [{ name: "rice", measure: "100 g", current: null }] };
  assert.deepEqual(purchaseRecoveryFor(pending, current.state), expected);
  const retry = prepareKitchenWrite(writes[0], current.revision).command;
  assert.deepEqual(retry, command);
  const { body } = await post(retry, owner);
  assert.deepEqual(body, { commandId: "purchase", applied: true, replayed: true, document: committed });
  const receipt = recoveredPurchase(retry, body, true);
  assert.deepEqual(purchaseRecoveryFor(receipt, null), { ...expected, replayed: true });
  const corrected = edit === "rice stocktake";
  assert.deepEqual(purchaseRecoveryFor(receipt, current.state), {
    commandId: "purchase", replayed: true, status: corrected ? "review" : "confirmed",
    items: [{ name: "rice", measure: "100 g", current: corrected ? "260 g" : "300 g" }],
  });
  assert.equal(current.state.shoppingPurchases.length, 1);
  assert.equal(database.prepare("SELECT COUNT(*) AS n FROM kitchen_command_receipt WHERE command_id='purchase'").get().n, 1);
  assert.deepEqual(await saved(app, context), current);
});

test("hosted receipts are scoped to actor and household and cannot bypass membership revocation", async () => {
  seedHosted();
  const owner = await post(add("same-id"), { user: "owner" }); assert.equal(owner.status, 200);
  const other = await post(add("same-id"), { user: "other", home: "home-b" }); assert.equal(other.status, 200); assert.equal(other.body.replayed, false);
  const memberCommand = add("same-id", 1, { batches: [{ id: "beans", name: "beans", measure: "1 kg" }] });
  const member = await post(memberCommand, { user: "member" }); assert.equal(member.status, 200); assert.equal(member.body.replayed, false);
  const context = await app.household.requireHousehold(request(memberCommand, { user: "member" }));
  database.prepare("DELETE FROM member WHERE userId=?").run("member");
  assert.equal((await post(memberCommand, { user: "member" })).status, 403);
  await assert.rejects(app.service.kitchenService.execute(memberCommand, context), /access|membership|changed/i);
  const ownerContext = await app.household.requireHousehold(request(add(), { user: "owner" }));
  assert.equal((await saved(app, ownerContext)).revision, 2);
});

test("members cannot write shared profile commands or replay an owner receipt", async () => {
  seedHosted();
  const profile = { version: 1, allergies: ["peanut"], diet: "No restriction", dislikes: [], skillLevel: "Confident beginner", budget: "Medium", equipment: ["Stovetop"] };
  const command = { type: "SetCookingProfile", commandId: "requirements", expectedRevision: 0, profile };
  assert.equal((await post(command, { user: "owner" })).status, 200);
  const result = await post({ ...command, expectedRevision: 1, profile: { ...profile, allergies: [] } }, { user: "member" });
  assert.equal(result.status, 403);
  const context = await app.household.requireHousehold(request(command, { user: "owner" }));
  assert.deepEqual((await saved(app, context)).state.cookingProfile.allergies, ["peanut"]);
  database.prepare("UPDATE member SET role='member' WHERE userId='owner'").run();
  const demoted = await post(command, { user: "owner" });
  assert.equal(demoted.status, 403); assert.equal(demoted.body.error.code, "OWNER_REQUIRED");
});

test("failed receipt insertion and failed state mutation both roll back the complete command", async () => {
  for (const revision of [0, 1]) {
    for (const target of ["kitchen_command_receipt", "kitchen_state"]) {
      database.exec("DELETE FROM kitchen_command_receipt; DELETE FROM kitchen_state");
      if (revision) await app.service.kitchenService.save(0, baseState());
      const before = await saved();
      const event = target === "kitchen_state" && revision ? "UPDATE" : "INSERT";
      database.exec(`CREATE TEMP TRIGGER fail_command BEFORE ${event} ON ${target} BEGIN SELECT RAISE(ABORT,'injected storage failure'); END`);
      try {
        const result = await post(add("retry-after-rollback", revision));
        assert.equal(result.status, 503); assert.equal(result.body.error.code, "KITCHEN_UNAVAILABLE");
        assert.deepEqual(await saved(), before);
        assert.equal(database.prepare("SELECT count(*) AS n FROM kitchen_command_receipt").get().n, 0);
      } finally { database.exec("DROP TRIGGER fail_command"); }
      const retry = await post(add("retry-after-rollback", revision));
      assert.equal(retry.status, 200); assert.equal(retry.body.replayed, false);
      assert.equal(retry.body.document.revision, revision + 1);
      assert.equal(retry.body.document.state.pantry.length, 1);
    }
  }
});

test("membership revoked between preflight and receipt lookup prevents an otherwise exact replay", async () => {
  seedHosted();
  const command = add(); assert.equal((await post(command, { user: "member" })).status, 200);
  let revoked = false;
  beforeStatement = sql => {
    if (!revoked && sql.startsWith("SELECT request_hash,document_json")) {
      revoked = true; database.prepare("DELETE FROM member WHERE userId='member'").run();
    }
  };
  const retry = await post(command, { user: "member" });
  assert.equal(revoked, true); assert.equal(retry.status, 403);
  assert.equal(database.prepare("SELECT count(*) AS n FROM kitchen_command_receipt").get().n, 1);
});

test("membership revoked between state read and atomic claim prevents both receipt and mutation", async () => {
  seedHosted();
  let revoked = false;
  beforeStatement = sql => {
    if (!revoked && sql.startsWith("INSERT INTO kitchen_command_receipt")) {
      revoked = true; database.prepare("DELETE FROM member WHERE userId='member'").run();
    }
  };
  const result = await post(add(), { user: "member" });
  assert.equal(revoked, true); assert.equal(result.status, 403);
  assert.equal(database.prepare("SELECT count(*) AS n FROM kitchen_command_receipt").get().n, 0);
  assert.equal(database.prepare("SELECT count(*) AS n FROM kitchen_state").get().n, 0);
});

test("a no-op still claims its revision atomically and a conflict does not consume its ID", async () => {
  const initial = await app.service.kitchenService.save(0, baseState());
  const command = { type: "RemovePantryBatch", commandId: "noop-race", expectedRevision: initial.revision, snapshot: add().batches[0] };
  let raced = false;
  beforeStatement = sql => {
    if (!raced && sql.startsWith("INSERT INTO kitchen_command_receipt")) {
      raced = true; database.prepare("UPDATE kitchen_state SET revision=revision+1").run();
    }
  };
  const result = await post(command);
  assert.equal(result.status, 409); assert.equal(result.body.error.code, "REVISION_CONFLICT");
  assert.equal(result.body.current.revision, 2);
  assert.equal(database.prepare("SELECT count(*) AS n FROM kitchen_command_receipt").get().n, 0);
  beforeStatement = undefined;
  const retry = await post({ ...command, expectedRevision: 2 });
  assert.equal(retry.status, 200); assert.equal(retry.body.applied, false); assert.equal(retry.body.replayed, false);
  assert.equal(retry.body.document.revision, 2);
});

test("an actor moving to another household can reuse an ID without sharing the old receipt", async () => {
  seedHosted();
  const first = await post(add(), { user: "owner" }); assert.equal(first.status, 200);
  database.prepare("DELETE FROM member WHERE userId='owner'").run();
  database.prepare("INSERT INTO member(id,organizationId,userId,role,createdAt) VALUES(?,?,?,?,?)").run("owner-second-home", "home-b", "owner", "member", new Date().toISOString());
  const second = await post(add("add-rice", 0, { batches: [{ id: "beans", name: "beans", measure: "2 kg" }] }), { user: "owner", home: "home-b" });
  assert.equal(second.status, 200); assert.equal(second.body.replayed, false);
  assert.deepEqual(second.body.document.state.pantry.map(item => item.id), ["beans"]);
  assert.equal((await post(add(), { user: "owner" })).status, 403);
  assert.equal(database.prepare("SELECT count(*) AS n FROM kitchen_command_receipt WHERE actor_id='owner'").get().n, 2);
});

async function planFixture(t, now = Date.now()) {
  // A review expires at household midnight. Keep the worker and the atomic
  // SQL day guard on one clock, including tests that advance it explicitly.
  t.mock.timers.enable({ apis: ["Date"], now });
  database.function("unixepoch", () => Math.floor(Date.now() / 1000));
  database.exec("DELETE FROM recipes; DELETE FROM recipe_sources;");
  database.exec(fixtureSql({ journeys: true }));
  await attachCatalogReadBinding(app.sources, app.env);
  const previewRoute = await app.sources.import("app/api/kitchen/fill-empty-days/preview/route.ts");
  const applyRoute = await app.sources.import("app/api/kitchen/fill-empty-days/apply/route.ts");
  const { addDateDays, weekStart } = await app.sources.import("app/lib/kitchen-state.ts");
  const options = { week: addDateDays(weekStart(), 7), seed: 23, preferReviewedMains: true, expectedRevision: 0, timezone: "UTC" };
  async function send(route, payload, actor) {
    const response = await route.POST(request(payload, actor));
    assert.equal(response.headers.get("cache-control"), "no-store");
    return { status: response.status, ...await response.json() };
  }
  return {
    options,
    preview: (input = options, actor) => send(previewRoute, input, actor),
    apply: (review, commandId = "apply-week", actor) => send(applyRoute, { review, commandId }, actor),
  };
}

async function recipeUpdateFixture(t, customize = () => {}) {
  const { options: { week: date } } = await planFixture(t);
  const { createPlannedMeal } = await app.sources.import("app/lib/kitchen-state.ts");
  const { catalogReadService } = await app.sources.import("app/lib/catalog-read-service.ts");
  const [source] = await catalogReadService.list(1000, { forKitchen: true, recipeId: "fixture-tomato-rice" });
  const meal = createPlannedMeal(date, source.recipe);
  const state = { ...baseState(), meals: { [date]: meal } };
  customize(meal, state, source);
  const initial = await app.service.kitchenService.save(0, state);
  const previewRoute = await app.sources.import("app/api/kitchen/recipe-update/preview/route.ts");
  const applyRoute = await app.sources.import("app/api/kitchen/recipe-update/apply/route.ts");
  const options = { date, expectedMealId: meal.id, expectedRevision: initial.revision, timezone: "UTC" };
  const send = async (route, payload, actor) => {
    const response = await route.POST(request(payload, actor));
    assert.equal(response.headers.get("cache-control"), "no-store");
    return { status: response.status, body: await response.json() };
  };
  const preview = (fields = {}, actor) => send(previewRoute, { ...options, ...fields }, actor);
  const apply = (review, commandId = "replace-recipe", actor) => send(applyRoute, { commandId, review }, actor);
  const revise = () => database.exec(`
    UPDATE recipe_ingredients SET original_measure='250 g' WHERE recipe_id='fixture-tomato-rice' AND position=0;
    UPDATE recipe_instruction_steps SET text='Bake the rice and tomatoes.' WHERE recipe_id='fixture-tomato-rice' AND position=1;
    UPDATE recipe_instruction_steps SET position=position+10 WHERE recipe_id='fixture-tomato-rice';
    INSERT INTO recipe_instruction_steps(recipe_id,section_id,position,text) VALUES ('fixture-tomato-rice','fixture-tomato-rice-steps',0,'Oven');
    UPDATE recipes SET version=version+1 WHERE id='fixture-tomato-rice';`);
  return { date, meal, initial, preview, revise, apply };
}

test("recipe update preview compares the approved method and amounts without modifying the saved kitchen", async t => {
  const { meal, initial, preview, revise } = await recipeUpdateFixture(t);
  revise();
  const { status, body } = await preview();
  assert.equal(status, 200);
  assert.equal(body.status, "changed");
  assert.deepEqual(body.comparison.saved, meal.recipe);
  assert.equal(body.comparison.current.source.name, "Original test fixtures");
  assert.deepEqual(body.comparison.changes.map(({ kind, before, after }) => [kind, before, after]), [
    ["ingredient", "200 g", "250 g"], ["method", "Main method", "Oven"],
    ["instruction", "Simmer the rice and tomatoes for 10 minutes.", "Bake the rice and tomatoes."],
  ]);
  assert.deepEqual(body.shoppingDelta.map(({ name, before, after, added, needsReview }) => [name, before, after, added, needsReview]),
    [["rice", "200 g", "250 g", "50 g", false]]);
  assert.notEqual(body.replacement.id, meal.id);
  assert.deepEqual(body.replacement.recipe, body.comparison.current);
  assert.equal(body.review.expectedMealId, meal.id);
  assert.deepEqual((await preview()).body, body);
  assert.deepEqual(await saved(), initial);
  assert.equal(database.prepare("SELECT count(*) AS n FROM kitchen_command_receipt").get().n, 0);
});

test("recipe update preview includes the rest of this week and deducts available stock only once", async t => {
  const { addDateDays, createPlannedMeal } = await app.sources.import("app/lib/kitchen-state.ts");
  const { initial, preview, revise } = await recipeUpdateFixture(t, (meal, state) => {
    state.pantry.push({ id: "bag", name: "rice", measure: "100 g" });
    for (const offset of [1, 7]) {
      const date = addDateDays(meal.date, offset);
      state.meals[date] = createPlannedMeal(date, meal.recipe);
    }
  });
  revise();
  const { body } = await preview();
  assert.deepEqual(body.shoppingDelta.map(({ name, before, after, added }) => [name, before, after, added]),
    [["rice", "300 g", "350 g", "50 g"]]);
  assert.deepEqual(await saved(), initial);
});

test("recipe update preview hides display-only changes, missing recipes and withdrawn source permissions", async t => {
  const { initial, preview, revise } = await recipeUpdateFixture(t);
  database.exec("UPDATE recipe_sources SET allow_images=1; UPDATE recipes SET image_url='https://example.invalid/other.jpg'");
  assert.deepEqual((await preview()).body, { status: "unchanged" });
  revise();
  for (const permission of ["allow_display", "allow_index_text", "allow_cache"]) {
    database.exec(`UPDATE recipe_sources SET ${permission}=0`);
    assert.deepEqual(await preview(), { status: 200, body: { status: "unavailable" } });
    database.exec(`UPDATE recipe_sources SET ${permission}=1`);
  }
  database.exec("UPDATE recipe_sources SET approval_status='pending'");
  assert.deepEqual((await preview()).body, { status: "unavailable" });
  database.exec("UPDATE recipe_sources SET approval_status='approved'");
  database.exec("DELETE FROM recipes WHERE id='fixture-tomato-rice'");
  assert.deepEqual((await preview()).body, { status: "unavailable" });
  assert.deepEqual(await saved(), initial);
});

test("recipe update preview validates the target and refuses stale or caller-supplied recipe data", async t => {
  const { initial, preview, revise } = await recipeUpdateFixture(t);
  revise();
  for (const fields of [{ date: "2028-02-31" }, { expectedMealId: "" }, { expectedRevision: -1 },
    { timezone: "not-a-zone" }, { recipeId: "fixture-fish-bowl" }, { recipe: {} }, { approved: true }]) {
    assert.equal((await preview(fields)).status, 400);
  }
  for (const fields of [{ expectedMealId: "another-dinner" }, { expectedRevision: 0 }]) {
    assert.equal((await preview(fields)).body.error.code, "REVISION_CONFLICT");
  }
  const read = app.env.CATALOG.fetch;
  app.env.CATALOG.fetch = async (...args) => {
    const result = await read(...args);
    database.exec("UPDATE recipe_sources SET allow_cache=0");
    return result;
  };
  try {
    const revoked = await preview();
    assert.equal(revoked.status, 409);
    assert.equal(revoked.body.error.code, "REVIEW_STALE");
    assert.doesNotMatch(JSON.stringify(revoked.body), /Bake the rice/);
  } finally { app.env.CATALOG.fetch = read; }
  assert.deepEqual(await saved(), initial);
});

for (const reason of ["locked", "cooked", "profile"]) test(`recipe update preview withholds a review for a ${reason} conflict`, async t => {
  const { DEFAULT_COOKING_PROFILE } = await app.sources.import("app/lib/kitchen-types.ts");
  const { initial, preview, revise, apply } = await recipeUpdateFixture(t, (meal, state) => {
    if (reason === "locked") meal.locked = true;
    if (reason === "cooked") {
      meal.status = "cooked";
      meal.completion = { id: "completed", at: new Date().toISOString(), deductions: [] };
    }
    if (reason === "profile") state.cookingProfile = { ...DEFAULT_COOKING_PROFILE, allergies: ["rice"] };
  });
  revise();
  const { body } = await preview();
  assert.equal(body.status, "changed");
  assert.equal(body.review, null);
  assert.match(body.blocked, /unlock|cooked|profile/i);
  assert.equal((await apply(body.review)).status, 400);
  assert.deepEqual(await saved(), initial);
});

test("recipe update confirmation saves the reviewed dinner once, adds 50 g to weekly Shopping and replays a lost response", async t => {
  const { shoppingForWeek } = await app.sources.import("app/lib/shopping-purchases.ts");
  const { date, initial, preview, revise, apply } = await recipeUpdateFixture(t);
  revise();
  const { body: { review, replacement } } = await preview();
  assert.deepEqual(await saved(), initial);
  const [first, retry] = await Promise.all([apply(review), apply(review)]);
  assert.equal(first.status, 200);
  assert.equal(retry.status, 200);
  assert.ok(first.body.applied);
  assert.notEqual(first.body.replayed, retry.body.replayed);
  assert.deepEqual(first.body.document, retry.body.document);
  const committed = await saved();
  assert.equal(committed.revision, initial.revision + 1);
  assert.deepEqual(committed.state, { ...initial.state, meals: { [date]: replacement } });
  const rice = state => shoppingForWeek(state, date, review.today).find(row => row.name === "rice").measure;
  assert.equal(rice(initial.state), "200 g");
  assert.equal(rice(committed.state), "250 g");
  assert.equal((await apply(review, "second-update")).body.error.code, "REVISION_CONFLICT");
  assert.equal((await apply({ ...review, digest: "0".repeat(64) })).body.error.code, "COMMAND_ID_REUSED");
  const later = await post(add("later-stock", committed.revision));
  assert.equal(later.status, 200);
  assert.deepEqual((await apply(review)).body, { ...first.body, replayed: true });
  assert.deepEqual(await saved(), later.body.document);
});

test("recipe update keeps servings, recalculates against the new yield and resets only dinner-specific choices", async t => {
  const { allocateMealStock } = await app.sources.import("app/lib/quantities.ts");
  const { date, initial, preview, revise, apply } = await recipeUpdateFixture(t, (meal, state, source) => {
    meal.servings = 3;
    meal.ingredientOverrides = { 0: "180 g" };
    meal.personalAmountIndices = [0];
    meal.planningIngredients[0].measure = "160 g";
    state.personalRecipeAmounts = { [meal.recipeId]: { contentHash: source.contentHash, referenceServings: 2,
      amounts: [{ ingredientIndex: 0, originalName: "rice", measure: "160 g" }] } };
    const sourceName = "150 g of dry or 500 g of cooked chickpeas";
    const extra = [{ name: sourceName, measure: "" }, { name: "lemon zest", measure: "1 tsp" }];
    meal.recipe.ingredients.push(...extra);
    meal.planningIngredients.push(...extra);
    meal.chickpeaChoices = [{ ingredientIndex: 2, sourceName, form: "cooked" }];
    state.pantry.push({ id: "stock", name: "rice", measure: "100 g" }, { id: "fruit", name: "lemons", measure: "1" });
    const [{ basis }] = allocateMealStock(meal, state.pantry, meal.date).citrusReviews;
    meal.citrusChoices = [{ fruit: "lemon", basis, count: 1 }];
  });
  revise();
  database.exec("UPDATE recipes SET servings=5 WHERE id='fixture-tomato-rice'");
  const { body: { review, replacement, shoppingDelta } } = await preview();
  assert.deepEqual(await saved(), initial);
  assert.equal(replacement.baseServings, 5);
  assert.equal(replacement.servings, 3);
  assert.equal(replacement.planningIngredients[0].measure, "250 g");
  assert.deepEqual(replacement.ingredientOverrides, {});
  for (const field of ["chickpeaChoices", "citrusChoices", "personalAmountIndices"]) assert.equal(replacement[field], undefined);
  const rice = shoppingDelta.find(delta => delta.name === "rice");
  assert.equal(rice.before, "80 g");
  assert.equal(rice.after, "50 g"); // 250 × 3/5 servings less the same 100 g in stock.
  assert.equal((await apply(review)).status, 200);
  assert.deepEqual((await saved()).state, { ...initial.state, meals: { [date]: replacement } });
});

for (const [oldYield, newYield, servings, batches] of [[null, null, null, 1.5], [null, 2, 2, 1], [2, null, null, 1]]) {
  test(`recipe update carries compatible batches or uses the reviewed source default (yield ${oldYield} to ${newYield})`, async t => {
    const { date, preview, revise, apply } = await recipeUpdateFixture(t, meal => {
      if (oldYield === null) {
        delete meal.recipe.servings;
        meal.servings = meal.baseServings = null;
        meal.batches = 1.5;
      } else meal.servings = 4;
    });
    revise();
    database.prepare("UPDATE recipes SET servings=? WHERE id='fixture-tomato-rice'").run(newYield);
    const { body: { review, replacement } } = await preview();
    assert.equal(replacement.servings, servings);
    assert.equal(replacement.batches, batches);
    assert.equal((await apply(review)).status, 200);
    assert.deepEqual((await saved()).state.meals[date], replacement);
  });
}

test("recipe update rejects altered review fields, an expired review and a newly locked meal without claiming a receipt", async t => {
  const { initial, preview, revise, apply, date } = await recipeUpdateFixture(t);
  revise();
  const { body: { review, replacement } } = await preview();
  for (const delta of [{ replacement }, { locked: false }, { catalogRevision: -1 }, { digest: "invalid" }]) {
    assert.equal((await apply({ ...review, ...delta })).status, 400);
  }
  for (const delta of [{ digest: "0".repeat(64) }, { today: date }, { timezone: "Pacific/Auckland" }]) {
    assert.equal((await apply({ ...review, ...delta })).body.error.code, "REVIEW_STALE");
  }
  t.mock.timers.tick(86_400_000);
  assert.equal((await apply(review)).body.error.code, "REVIEW_STALE");
  assert.deepEqual(await saved(), initial);
  const fresh = (await preview()).body.review;
  const state = structuredClone(initial.state);
  state.meals[date].locked = true;
  const locked = await app.service.kitchenService.save(initial.revision, state);
  assert.equal((await apply(fresh)).body.error.code, "REVISION_CONFLICT");
  assert.equal((await apply({ ...fresh, expectedRevision: locked.revision })).body.error.code, "REVIEW_STALE");
  assert.deepEqual(await saved(), locked);
  assert.equal(database.prepare("SELECT count(*) AS n FROM kitchen_command_receipt").get().n, 0);
});

test("recipe update checks catalog freshness again at the atomic write, including a withdrawn source", async t => {
  const { initial, preview, revise, apply } = await recipeUpdateFixture(t);
  revise();
  const { body: { review } } = await preview();
  database.exec("UPDATE recipe_instruction_steps SET text='Changed again' WHERE recipe_id='fixture-tomato-rice' AND position=11");
  assert.equal((await apply(review)).body.error.code, "REVIEW_STALE");
  const fresh = (await preview()).body.review;
  beforeStatement = sql => {
    if (sql.startsWith("INSERT INTO kitchen_command_receipt")) database.exec("UPDATE recipe_sources SET allow_cache=0");
  };
  const refused = await apply(fresh);
  beforeStatement = undefined;
  assert.equal(refused.body.error.code, "REVIEW_STALE");
  assert.deepEqual((await preview()).body, { status: "unavailable" });
  assert.deepEqual(await saved(), initial);
  assert.equal(database.prepare("SELECT count(*) AS n FROM kitchen_command_receipt").get().n, 0);
});

test("recipe update confirmation belongs to its reviewer and requires continuing household access", async t => {
  const { meal, preview, revise, apply } = await recipeUpdateFixture(t);
  revise();
  seedHosted();
  app.configure({ ...hostedSettings, HOSTED_RECIPE_SOURCE_IDS: "test-fixtures" });
  const member = { user: "member" };
  const placed = await post({ type: "PlaceDinner", meal, expectedMealId: null, commandId: "save-dinner", expectedRevision: 0 }, member);
  assert.equal(placed.status, 200);
  const { body: { review } } = await preview({ timezone: "Pacific/Auckland" }, member);
  assert.equal(review.timezone, "UTC");
  assert.equal((await apply(review, "other-actor", { user: "owner" })).body.error.code, "REVIEW_STALE");
  beforeStatement = sql => {
    if (sql.startsWith("INSERT INTO kitchen_command_receipt")) database.exec("DELETE FROM member WHERE userId='member'");
  };
  assert.equal((await apply(review, "member-update", member)).status, 403);
  beforeStatement = undefined;
  assert.equal(database.prepare("SELECT count(*) AS n FROM kitchen_command_receipt WHERE command_id <> 'save-dinner'").get().n, 0);
  assert.equal(database.prepare("SELECT revision FROM kitchen_state WHERE id='home-a'").get().revision, 1);
});

async function chatFixture(t) {
  const { options: { week } } = await planFixture(t);
  const turn = await app.sources.import("app/api/kitchen/plan-chat/turn/route.ts");
  const apply = await app.sources.import("app/api/kitchen/plan-chat/apply/route.ts");
  async function send(route, body, actor) {
    const response = await route.POST(request(body, actor));
    assert.equal(response.headers.get("cache-control"), "no-store");
    return { status: response.status, ...await response.json() };
  }
  return {
    turn: (message, fields = {}, actor) => send(turn, { week, timezone: "UTC", expectedRevision: 0, message, ...fields }, actor),
    apply: (review, id = "chat-confirmed", actor) => send(apply, { review, commandId: id }, actor),
  };
}

test("Plan chat bounds restored thread context and validates clarification choices before interpreting them", async t => {
  const chat = await chatFixture(t);
  for (const context of [
    { recipeIds: ["1", "2", "3", "4"] }, { focusedRecipeId: "x".repeat(201) },
    { focusedRecipeId: "fixture-tomato-rice", focusedMealId: "x".repeat(201) },
    { suggestionDate: "2026-02-30" },
    { clarification: { kind: "placement_recipe", date: "Friday" } },
    { clarification: { kind: "purchase_amount", name: "rice", append: "yes" } },
    { clarification: { kind: "saved_dinner_day", recipeId: "", request: "Why that one?" } },
    { clarification: { kind: "saved_dinner_day", recipeId: "fixture-tomato-rice", request: "a".repeat(1001) } },
    { choiceRevision: 0, choices: [{ label: "Use stock", actions: [{ kind: "replace_kitchen", state: {} }] }] },
    { choices: [{ label: "Use stock", actions: [{ kind: "pantry_add", name: "rice", measure: "20 g" }] }] },
  ]) {
    const result = await chat.turn("Use stock", { context });
    assert.equal(result.status, 400);
    assert.equal(result.error.code, "INVALID_COMMAND");
  }
  const valid = await chat.turn("Why that one?", { context: { focusedRecipeId: "fixture-tomato-rice", recipeIds: ["fixture-fish-bowl", "fixture-tomato-rice"] } });
  assert.equal(valid.kind, "answer"); assert.equal(valid.context.focusedRecipeId, "fixture-tomato-rice");
  assert.deepEqual(valid.context.recipeIds, ["fixture-fish-bowl", "fixture-tomato-rice"]);
  assert.equal((await saved()).revision, 0);
});

test("an explicit suggestion replaces a saved-dinner day prompt even when it is the same recipe", async t => {
  const chat = await chatFixture(t);
  const recipeId = "fixture-tomato-rice";
  const context = { focusedRecipeId: recipeId, recipeIds: ["fixture-fish-bowl", recipeId],
    clarification: { kind: "saved_dinner_day", recipeId, request: "Why does that one fit?" } };
  const ordinal = await chat.turn("Why the second one?", { context });
  assert.equal(ordinal.kind, "answer");
  assert.equal(ordinal.context.focusedRecipeId, recipeId);
  assert.equal(ordinal.context.focusedMealId, null);
  assert.equal(ordinal.context.clarification, undefined);
  const followUp = await chat.turn("Why that one?", { context: ordinal.context });
  assert.equal(followUp.kind, "answer");
  assert.equal(followUp.context.focusedMealId, null);

  const suggestions = await chat.turn("Suggest dinners for Thursday", { context });
  assert.equal(suggestions.kind, "answer");
  assert.equal(suggestions.context.focusedRecipeId, undefined);
  assert.equal(suggestions.context.clarification, undefined);
  assert.equal((await saved()).revision, 0);
});

test("Plan chat previews and revises actual stock, then applies exactly once even when the acknowledgement is lost", async t => {
  const chat = await chatFixture(t);
  const draft = await chat.turn("Add 100 g of rice to the pantry");
  assert.equal(draft.status, 200); assert.equal(draft.kind, "proposal");
  const revised = await chat.turn("Make that 75 g", { proposal: draft.proposal.review });
  assert.equal(revised.kind, "proposal", revised.message);
  assert.equal(revised.proposal.review.actions[0].measure, "75 g");
  assert.equal((await saved()).revision, 0);
  assert.equal(database.prepare("SELECT count(*) AS n FROM kitchen_command_receipt").get().n, 0);
  const review = revised.proposal.review;
  const changed = { ...review, actions: [{ kind: "pantry_add", name: "rice", measure: "500 g" }] };
  assert.equal((await chat.apply(changed)).error.code, "REVIEW_STALE");
  assert.equal((await chat.apply({ ...review, unreviewedState: {} })).status, 400);
  const [first, retry] = await Promise.all([chat.apply(review), chat.apply(review)]);
  assert.equal(first.status, 200); assert.equal(retry.status, 200);
  assert.notEqual(first.replayed, retry.replayed);
  assert.deepEqual(first.document, retry.document);
  assert.deepEqual(first.document.state.pantry.map(item => item.measure), ["75 g"]);
  const later = await post(add("later-batch", 1, { batches: [{ id: "beans", name: "beans", measure: "250 g" }] }));
  assert.equal((await chat.apply(review)).replayed, true);
  assert.deepEqual(await saved(), later.body.document);
  assert.equal((await chat.apply(changed)).error.code, "COMMAND_ID_REUSED");
});

test("Plan chat refreshes unrelated edits and rechecks catalog revision at the atomic claim", async t => {
  const chat = await chatFixture(t);
  const draft = await chat.turn("Add 100 g rice to the pantry");
  const review = draft.proposal.review;
  assert.equal((await chat.turn("Why that one?", { proposal: review })).clearProposal, false);
  assert.equal((await saved()).revision, 0);

  await post(add("unrelated", 0, { batches: [{ id: "beans", name: "beans", measure: "1 kg" }] }));
  const fresh = await chat.turn("", { proposal: review, refresh: true, expectedRevision: 1 });
  assert.equal(fresh.kind, "proposal"); assert.equal(fresh.proposal.review.expectedRevision, 1);
  assert.notEqual(fresh.proposal.review.digest, review.digest);
  let changed = false;
  beforeStatement = sql => {
    if (sql.startsWith("INSERT INTO kitchen_command_receipt")) {
      database.prepare("UPDATE recipe_catalog_revision SET revision=revision+1 WHERE id=1").run();
      changed = true;
    }
  };
  assert.equal((await chat.apply(fresh.proposal.review)).error.code, "REVIEW_STALE");
  assert.ok(changed);
  assert.deepEqual((await saved()).state.pantry.map(batch => batch.id), ["beans"]);
});

for (const { scenario, checked, amount } of [
  { scenario: "the remaining shortage changes the row key", checked: false, amount: "20 g" },
  { scenario: "the checked row retains its purchase cycle", checked: true, amount: "1 cup" },
]) test(`a household member's rice purchase clears another member's pending purchase when ${scenario}`, async t => {
  const chat = await chatFixture(t);
  seedHosted();
  app.configure({ ...hostedSettings, HOSTED_RECIPE_SOURCE_IDS: "test-fixtures" });
  const owner = { user: "owner" }, member = { user: "member" };
  let expectedRevision = 0;
  async function applyAsOwner(message, id) {
    const proposal = await chat.turn(message, { expectedRevision }, owner);
    assert.equal(proposal.kind, "proposal", proposal.message);
    const applied = await chat.apply(proposal.proposal.review, id, owner);
    assert.equal(applied.status, 200);
    assert.equal(applied.document.revision, ++expectedRevision);
    return applied.document;
  }
  await applyAsOwner("Use Tomato Rice on Monday", "dinner");
  if (checked) await applyAsOwner("Check off rice", "check-rice");
  const message = `I bought ${amount} of rice`;
  const draft = await chat.turn(message, { expectedRevision }, member);
  assert.equal(draft.kind, "proposal", draft.message);

  await applyAsOwner("I bought 1 tomato", "buy-tomato");
  const refreshed = await chat.turn("", { expectedRevision, refresh: true, proposal: draft.proposal.review }, member);
  assert.equal(refreshed.kind, "proposal", refreshed.message);

  const committed = await applyAsOwner(message, "buy-rice");
  assert.equal((await chat.apply(refreshed.proposal.review, "stale-rice", member)).status, 409);
  const stale = await chat.turn("", { expectedRevision, refresh: true, proposal: refreshed.proposal.review }, member);
  assert.equal(stale.kind, "clarification", stale.message);
  assert.equal(stale.clearProposal, true);
  assert.equal(stale.proposal, undefined);
  assert.match(stale.message, /check shopping/i);
  const current = database.prepare("SELECT revision, state_json FROM kitchen_state WHERE id='home-a'").get();
  assert.equal(current.revision, committed.revision);
  const state = JSON.parse(current.state_json);
  assert.equal(state.shoppingPurchases.filter(purchase => purchase.items.some(item => item.pantry.name === "rice")).length, 1);
  assert.equal(state.pantry.filter(item => item.name === "rice").length, 1);

  const fresh = await chat.turn(message, { expectedRevision }, member);
  assert.equal(fresh.kind, "proposal", fresh.message);
});

test("restoring chat after a batch was replaced asks again and cannot assign the change to the new batch", async t => {
  const chat = await chatFixture(t);
  await post(add("initial"));
  const draft = await chat.turn("Set pantry rice to 500 g", { expectedRevision: 1 });
  assert.equal(draft.kind, "proposal", draft.message);
  const review = draft.proposal.review;
  await app.service.kitchenService.save(1, { ...baseState(), pantry: [{ id: "new-rice", name: "rice", measure: "1 kg" }] });
  const stale = await chat.apply(review);
  assert.equal(stale.status, 409);
  const refreshed = await chat.turn("", { expectedRevision: 2, refresh: true, proposal: review });
  assert.equal(refreshed.kind, "clarification"); assert.equal(refreshed.clearProposal, true);
  assert.equal(refreshed.proposal, undefined);
  assert.equal((await saved()).state.pantry[0].measure, "1 kg");
});

test("chat review binds its actor and rechecks membership when the receipt is claimed", async t => {
  const chat = await chatFixture(t);
  seedHosted();
  app.configure({ ...hostedSettings, HOSTED_RECIPE_SOURCE_IDS: "test-fixtures" });
  const actor = { user: "member" };
  const draft = await chat.turn("Add 100 g rice to the pantry", {}, actor);
  assert.equal(draft.kind, "proposal", draft.message);
  const review = draft.proposal.review;
  assert.equal((await chat.apply(review, "another-actor", { user: "owner" })).status, 409);
  assert.equal((await chat.turn("Add 100 g rice", {}, { user: "other", home: "home-a" })).status, 403);
  beforeStatement = sql => {
    if (sql.startsWith("INSERT INTO kitchen_command_receipt")) database.prepare("DELETE FROM member WHERE userId='member'").run();
  };
  assert.equal((await chat.apply(review, "revoked", actor)).status, 403);
  assert.equal(database.prepare("SELECT count(*) AS n FROM kitchen_command_receipt").get().n, 0);
});

test("a read-only plan saves exactly the reviewed meals, then concurrent and lost-response retries return the original receipt", async t => {
  const plan = await planFixture(t);
  const proposal = await plan.preview();
  assert.equal(proposal.status, 200);
  assert.ok(proposal.preview.additions.length > 1);
  assert.equal((await saved()).revision, 0);
  assert.equal(database.prepare("SELECT count(*) AS n FROM kitchen_command_receipt").get().n, 0);

  const results = await Promise.all([plan.apply(proposal.review), plan.apply(proposal.review)]);
  assert.deepEqual(results.map(result => result.status), [200, 200]);
  assert.equal(results.filter(result => !result.replayed).length, 1);
  const committed = results[0].document;
  assert.deepEqual(Object.values(committed.state.meals), proposal.preview.additions);
  assert.equal(committed.revision, 1);
  assert.equal(database.prepare("SELECT count(*) AS n FROM kitchen_command_receipt").get().n, 1);

  const later = await post(add("later", 1));
  database.exec("UPDATE recipe_sources SET approval_status='revoked'");
  const retry = await plan.apply(proposal.review);
  assert.equal(retry.status, 200); assert.equal(retry.replayed, true);
  assert.deepEqual(retry.document, committed);
  assert.deepEqual(await saved(), later.body.document);
  assert.equal((await plan.apply({ ...proposal.review, seed: 9 })).error.code, "COMMAND_ID_REUSED");
});

test("reviewed Fill reopens a reappearing purchased shortage on Apply and preserves pending checkmarks", async t => {
  const plan = await planFixture(t);
  const { preview, review } = await plan.preview();
  const { shoppingForWeek } = await app.sources.import("app/lib/shopping-purchases.ts");
  const planned = { ...baseState(), meals: Object.fromEntries(preview.additions.map(meal => [meal.date, meal])) };
  const [reappears, pending] = shoppingForWeek(planned, review.week, review.today);
  const state = { ...baseState(), shoppingChecked: { [reappears.key]: true, [pending.key]: true },
    shoppingPurchases: [{ id: "old-receipt", week: review.week, at: "2026-10-26T12:00:00.000Z", items: [
      { key: reappears.key, pantry: { id: "used-batch", name: reappears.name, measure: reappears.measure } },
    ] }] }; // Legacy receipt with no cycle ID.
  const seeded = await app.service.kitchenService.save(0, state);
  const proposal = await plan.preview({ ...plan.options, expectedRevision: seeded.revision });
  assert.deepEqual((await saved()).state, state);
  const result = await plan.apply(proposal.review);
  assert.equal(result.status, 200);
  assert.equal(Boolean(result.document.state.shoppingChecked[reappears.key]), false);
  assert.equal(result.document.state.shoppingChecked[pending.key], true);
  assert.deepEqual(result.document.state.shoppingPurchases, state.shoppingPurchases);
  assert.deepEqual(result.document.state.pantry, state.pantry);
  assert.deepEqual((await plan.apply(proposal.review)).document, result.document);
});

test("reviewed fills with competing IDs advance only one revision, leaving the other review stale", async t => {
  const plan = await planFixture(t);
  const { review } = await plan.preview();
  const results = await Promise.all([plan.apply(review, "one"), plan.apply(review, "two")]);
  assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
  assert.equal(results.find(result => result.status === 409).error.code, "REVISION_CONFLICT");
  assert.equal((await saved()).revision, 1);
  assert.equal(database.prepare("SELECT count(*) AS n FROM kitchen_command_receipt").get().n, 1);
});

test("catalog content, metadata and source permission edits at the atomic claim invalidate a plan without saving any meal", async t => {
  const plan = await planFixture(t);
  for (const update of [
    "UPDATE recipe_instruction_steps SET text='Replacement instruction' WHERE id=(SELECT min(id) FROM recipe_instruction_steps)",
    "UPDATE recipe_metadata SET reviewed_by='Another reviewer' WHERE recipe_id=(SELECT min(recipe_id) FROM recipe_metadata)",
    "UPDATE recipe_sources SET allow_cache=0",
  ]) {
    const proposal = await plan.preview();
    assert.ok(proposal.preview.additions.length);
    let changed = false;
    beforeStatement = sql => {
      if (!changed && sql.startsWith("INSERT INTO kitchen_command_receipt")) {
        changed = true;
        database.exec(update);
      }
    };
    const rejected = await plan.apply(proposal.review);
    beforeStatement = undefined;
    assert.ok(changed); assert.equal(rejected.status, 409); assert.equal(rejected.error.code, "REVIEW_STALE");
    assert.equal((await saved()).revision, 0);
    assert.equal(database.prepare("SELECT count(*) AS n FROM kitchen_command_receipt").get().n, 0);
  }
  // A displayable source that forbids saving is never proposed, even on a fresh review.
  assert.deepEqual((await plan.preview()).preview.additions, []);
});

test("Apply rejects changed review input, an elapsed local day, and a kitchen changed since preview", async t => {
  // In Auckland it is already Monday, while UTC is still Sunday.
  const plan = await planFixture(t, Date.parse("2030-06-02T13:30:00Z"));
  const options = { ...plan.options, timezone: "Pacific/Auckland", week: "2030-06-03" };
  const proposal = await plan.preview(options);
  assert.equal(proposal.review.today, "2030-06-03");
  const utc = await plan.preview({ ...options, timezone: "UTC" });
  assert.equal(utc.review.today, "2030-06-02");
  for (const changes of [{ seed: 99 }, { digest: "0".repeat(64) }, { week: "2030-06-10" }]) {
    const rejection = await plan.apply({ ...proposal.review, ...changes });
    assert.equal(rejection.status, 409); assert.equal(rejection.error.code, "REVIEW_STALE");
  }
  assert.equal((await plan.preview({ ...options, timezone: "invalid/no-timezone" })).status, 400);
  assert.equal((await plan.apply({ ...proposal.review, meals: {} })).status, 400);
  t.mock.timers.tick(86_400_000);
  const rejection = await plan.apply(proposal.review);
  assert.equal(rejection.status, 409); assert.equal(rejection.error.code, "REVIEW_STALE");
  assert.equal((await saved()).revision, 0);

  assert.equal((await post(add("stock-change"))).status, 200);
  const stale = await plan.apply(proposal.review);
  assert.equal(stale.status, 409); assert.equal(stale.error.code, "REVISION_CONFLICT"); assert.equal(stale.current.revision, 1);
  assert.deepEqual(stale.current.state.meals, {});
});

test("household authorization scopes the review and a revoked member cannot claim a reviewed plan", async t => {
  const plan = await planFixture(t);
  seedHosted();
  app.configure({ ...hostedSettings, HOSTED_RECIPE_SOURCE_IDS: "test-fixtures" });
  const member = { user: "member" };
  const proposal = await plan.preview({ ...plan.options, timezone: "Pacific/Auckland" }, member);
  assert.equal(proposal.status, 200); assert.ok(proposal.preview.additions.length);
  assert.equal(proposal.review.timezone, "UTC", "the household sets the hosted timezone");
  for (const actor of [{ user: "other", home: "home-b" }, { user: "owner" }]) {
    const result = await plan.apply(proposal.review, "copy", actor);
    assert.equal(result.status, 409); assert.equal(result.error.code, "REVIEW_STALE");
  }
  const wrong = await plan.preview(plan.options, { user: "other", home: "home-a" });
  assert.equal(wrong.status, 403);
  beforeStatement = sql => {
    if (sql.startsWith("INSERT INTO kitchen_command_receipt")) database.prepare("DELETE FROM member WHERE userId='member'").run();
  };
  const revoked = await plan.apply(proposal.review, "member-apply", member);
  assert.equal(revoked.status, 403);
  assert.equal(database.prepare("SELECT count(*) AS n FROM kitchen_command_receipt").get().n, 0);
  assert.equal(database.prepare("SELECT count(*) AS n FROM kitchen_state").get().n, 0);
});

test("crossing local midnight during the atomic write leaves the reviewed week and receipt untouched", async t => {
  // The Auckland day containing the autumn DST transition lasts 25 hours.
  const initial = Date.parse("2030-04-06T11:30:00Z");
  const plan = await planFixture(t, initial);
  const { review } = await plan.preview({ ...plan.options, timezone: "Pacific/Auckland", week: "2030-04-08" });
  assert.equal(review.today, "2030-04-07");
  let invoked = false;
  beforeStatement = sql => {
    if (!invoked && sql.startsWith("INSERT INTO kitchen_command_receipt")) {
      invoked = true;
      t.mock.timers.setTime(Date.parse("2030-04-07T12:00:00Z"));
    }
  };
  const response = await plan.apply(review);
  assert.ok(invoked); assert.equal(response.status, 409); assert.equal(response.error.code, "REVIEW_STALE");
  assert.equal((await saved()).revision, 0);
  assert.equal(database.prepare("SELECT count(*) AS n FROM kitchen_command_receipt").get().n, 0);
});

test("session expiry during a reviewed Apply or a receipt lookup withholds the result at database time", async t => {
  // Preview on the same day as the preflight, even just after UTC midnight.
  // The session check still uses SQLite's real clock, already past expiry.
  const dbNow = database.prepare("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now') AS now").get().now;
  const expiry = Date.parse(dbNow) - 1000;
  const plan = await planFixture(t, expiry - 1);
  seedHosted();
  app.configure({ ...hostedSettings, HOSTED_RECIPE_SOURCE_IDS: "test-fixtures" });
  const context = await app.household.requireHousehold(request({}, { user: "member" }));
  const { applyFillEmptyDays, previewFillEmptyDays } = await app.sources.import("app/lib/fill-empty-days-service.ts");
  const original = await previewFillEmptyDays(plan.options, context);
  const first = { commandId: "already-confirmed", review: original.review };
  const savedPlan = await applyFillEmptyDays(first, context);
  const { addDateDays } = await app.sources.import("app/lib/kitchen-state.ts");
  const later = await previewFillEmptyDays({ ...plan.options, week: addDateDays(plan.options.week, 7), expectedRevision: savedPlan.document.revision }, context);
  assert.ok(later.preview.additions.length);

  database.prepare("UPDATE session SET expiresAt=? WHERE id=?").run(new Date(expiry).toISOString(), context.sessionId);
  for (const [prefix, input] of [
    ["INSERT INTO kitchen_command_receipt", { commandId: "queued-apply", review: later.review }],
    ["SELECT request_hash,document_json", first],
  ]) {
    t.mock.timers.setTime(expiry - 1);
    let reached = false;
    beforeStatement = sql => {
      if (!reached && sql.startsWith(prefix)) {
        reached = true;
        t.mock.timers.setTime(expiry);
      }
    };
    await assert.rejects(applyFillEmptyDays(input, context), error => error.code === "MEMBERSHIP_CHANGED");
    assert.ok(reached);
  }
  assert.equal(database.prepare("SELECT count(*) AS n FROM kitchen_command_receipt").get().n, 1);
  assert.equal(database.prepare("SELECT revision FROM kitchen_state WHERE id=?").get(context.householdId).revision, savedPlan.document.revision);
});

test("a source can withdraw photo permission while its dinners remain available to browse, review and save", async t => {
  const plan = await planFixture(t);
  const image = "https://example.invalid/original-fixture-photo.png";
  database.prepare("UPDATE recipes SET image_url=?").run(image);
  database.exec("UPDATE recipe_sources SET allow_images=1");
  const { catalogReadService } = await app.sources.import("app/lib/catalog-read-service.ts");
  const allowed = await plan.preview();
  assert.ok(allowed.preview.additions.length);
  assert.ok(allowed.preview.additions.every(meal => meal.recipe.image === image));
  assert.equal((await catalogReadService.list())[0].recipe.image, image);

  database.exec("UPDATE recipe_sources SET allow_images=0");
  assert.equal((await plan.apply(allowed.review)).error.code, "REVIEW_STALE");
  assert.ok(database.prepare("SELECT count(*) AS n FROM recipes WHERE image_url=?").get(image).n);
  const fresh = await plan.preview();
  assert.deepEqual(fresh.preview.additions.map(meal => meal.recipeId), allowed.preview.additions.map(meal => meal.recipeId));
  for (const row of await catalogReadService.list()) assert.equal(row.recipe.image, null);
  const result = await plan.apply(fresh.review);
  assert.equal(result.status, 200);
  for (const meal of Object.values(result.document.state.meals)) {
    assert.equal(meal.recipe.image, null);
    assert.ok(meal.recipe.ingredients.length && meal.recipe.instructions.length);
  }
});

test("a saved rice shortage survives Catalog and Chef outages and keeps its pending purchase", async t => {
  const chat = await chatFixture(t);
  const meal = await chat.turn("Use Tomato Rice on Monday");
  assert.equal((await chat.apply(meal.proposal.review, "place-rice")).status, 200);
  const draft = await chat.turn("I bought 75 g of rice", { expectedRevision: 1 });
  const before = await saved();
  const { CATALOG, CHEF } = app.env;
  let catalogCalls = 0, chefCalls = 0;
  app.env.CATALOG = { fetch() { catalogCalls++; throw new Error("Catalog is offline"); } };
  app.env.CHEF = { fetch() { chefCalls++; throw new Error("Chef is offline"); } };
  try {
    const fields = { expectedRevision: 1, proposal: draft.proposal.review };
    const answer = await chat.turn("Why do I need more rice?", fields);
    assert.equal(answer.status, 200);
    assert.equal(answer.kind, "answer");
    assert.match(answer.message, /rice: 200 g to buy/);
    assert.equal(answer.clearProposal, undefined);
    assert.equal(answer.proposal, undefined);
    assert.equal(catalogCalls, 0);
    assert.equal(chefCalls, 0);

    for (const message of ["Why do I need more rice and use Tomato Rice Friday?", "Use Tomato Rice Friday", "Make it 50 g instead"]) {
      const attempts = catalogCalls;
      assert.equal((await chat.turn(message, fields)).status, 503);
      assert.ok(catalogCalls > attempts);
    }
    assert.equal((await chat.apply(draft.proposal.review, "record-rice")).status, 503);
    assert.deepEqual(await saved(), before);
  } finally {
    Object.assign(app.env, { CATALOG, CHEF });
  }
  const applied = await chat.apply(draft.proposal.review, "record-rice");
  assert.equal(applied.status, 200);
  assert.deepEqual(applied.document.state.shoppingPurchases.map(row => row.items[0].pantry.measure), ["75 g"]);
});

for (const change of ["revision", "membership"]) {
  test(`a shortage answer rechecks household ${change} before returning`, async t => {
    const chat = await chatFixture(t);
    seedHosted();
    app.configure({ ...hostedSettings, HOSTED_RECIPE_SOURCE_IDS: "test-fixtures" });
    const owner = { user: "owner" }, member = { user: "member" };
    const dinner = await chat.turn("Use Tomato Rice on Monday", {}, owner);
    assert.equal((await chat.apply(dinner.proposal.review, "dinner", owner)).document.revision, 1);
    const original = app.env.KITCHEN;
    let confirmed = false;
    app.env.KITCHEN = { async fetch(url, init) {
      if (new URL(url).pathname === "/plan/confirm") {
        confirmed = true;
        if (change === "revision") database.prepare("UPDATE kitchen_state SET revision=revision+1 WHERE id='home-a'").run();
        else database.prepare("DELETE FROM member WHERE organizationId='home-a' AND userId='member'").run();
      }
      return original.fetch(url, init);
    } };
    try {
      const result = await chat.turn("Why do I need more rice?", { expectedRevision: 1 }, member);
      assert.equal(confirmed, true);
      assert.equal(result.status, change === "revision" ? 409 : 403);
      assert.equal(result.message, undefined);
    } finally {
      app.env.KITCHEN = original;
    }
  });
}
