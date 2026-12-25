import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { createHmac } from "node:crypto";
import { fixtureSql } from "../tools/testing/fixtures.mjs";
import { attachCatalogReadBinding } from "./helpers/catalog-binding.mjs";
import { createSourceLoader } from "../tools/testing/load-source.mjs";

const database = new DatabaseSync(":memory:");
database.exec("PRAGMA foreign_keys=ON");
for (const name of (await readdir(new URL("../drizzle/", import.meta.url))).filter(name => name.endsWith(".sql")).sort()) {
  database.exec(await readFile(new URL(`../drizzle/${name}`, import.meta.url), "utf8"));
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
  return { household, service, route, sources, env };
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
  app.household.configureHouseholdRuntime(hostedSettings);
}
beforeEach(() => {
  beforeStatement = undefined;
  database.exec("DELETE FROM organization; DELETE FROM user; DELETE FROM kitchen_state; DELETE FROM verification;");
  // The ledger is a separate aggregate for local kitchens as well.
  const ledger = database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='kitchen_command_receipt'").get();
  if (ledger) database.exec("DELETE FROM kitchen_command_receipt");
  queries.length = 0;
  app.household.configureHouseholdRuntime({ DB: binding });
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

async function planFixture() {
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

async function chatFixture() {
  const { options: { week } } = await planFixture();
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

test("Plan chat bounds restored thread context and validates clarification choices before interpreting them", async () => {
  const chat = await chatFixture();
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

test("an explicit suggestion replaces a saved-dinner day prompt even when it is the same recipe", async () => {
  const chat = await chatFixture();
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

test("Plan chat previews and revises actual stock, then applies exactly once even when the acknowledgement is lost", async () => {
  const chat = await chatFixture();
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

test("a purchase amount answers the open question before revising an earlier purchase", async () => {
  const chat = await chatFixture();
  const plan = await chat.turn("Use Tomato Rice on Monday and use Cheese Pasta on Tuesday");
  const initial = await chat.apply(plan.proposal.review, "two-dinners");
  const expectedRevision = initial.document.revision;
  const rice = await chat.turn("I bought 75 g of rice", { expectedRevision });
  const proposal = rice.proposal.review;
  const question = await chat.turn("Also I bought cheese", { expectedRevision, proposal });
  assert.equal(question.awaitingCorrection, true);
  assert.equal(question.context.clarification.name, "cheese");
  const reply = message => chat.turn(message, { expectedRevision, proposal, context: question.context });
  const bare = await reply("50 g");
  const revised = await reply("Make it 50 g");
  const expected = [{ kind: "purchase", name: "rice", measure: "75 g" }, { kind: "purchase", name: "cheese", measure: "50 g" }];
  assert.deepEqual(bare.proposal.review.actions, expected);
  assert.deepEqual(revised.proposal.review.actions, expected);
  assert.equal(revised.proposal.review.digest, bare.proposal.review.digest);
  const unclear = await reply("Make it half");
  assert.equal(unclear.awaitingCorrection, true);
  assert.equal(unclear.proposal, undefined);
  for (const message of ["0 g", "I bought 0 g of cheese"]) {
    const invalid = await reply(message);
    assert.equal(invalid.awaitingCorrection, true);
    assert.deepEqual(invalid.context.clarification, question.context.clarification);
    const retry = await chat.turn("Make it 50 g", { expectedRevision, proposal, context: invalid.context });
    assert.deepEqual(retry.proposal.review.actions, expected);
  }
  assert.deepEqual((await reply("I bought 50 g of cheese")).proposal.review.actions, expected);
  assert.deepEqual((await reply("Check off cheese")).proposal.review.actions, [
    expected[0], { kind: "check", name: "cheese", bought: true },
  ]);
  assert.deepEqual(await saved(), initial.document);
  const applied = await chat.apply(revised.proposal.review);
  assert.deepEqual(applied.document.state.pantry.map(row => [row.name, row.measure]), [["rice", "75 g"], ["cheese", "50 g"]]);
  assert.equal((await chat.apply(revised.proposal.review)).replayed, true);
  assert.equal((await saved()).state.shoppingPurchases.length, 2);
});

test("skipping a pending purchase uses saved stock, applying uses the preview and both leave the review intact", async () => {
  const chat = await chatFixture();
  const plan = await chat.turn("Use Tomato Rice on Monday and use Salmon Bowl on Friday and add 300 g of rice");
  const initial = await chat.apply(plan.proposal.review, "plan-with-stock");
  const expectedRevision = initial.document.revision;
  const pending = await chat.turn("I bought 75 g of rice", { expectedRevision });
  const proposal = pending.proposal.review;
  for (const condition of ["if I skip this purchase", "if we don’t apply it", "without applying the purchase", "if I apply this purchase"]) {
    const result = await chat.turn("How much rice would I need to buy " + condition + "?", { expectedRevision, proposal });
    assert.equal(result.kind, "answer", result.message);
    assert.equal(result.proposal, undefined);
    assert.ok(!result.awaitingCorrection && !result.clearProposal);
    const applying = condition === "if I apply this purchase";
    assert.match(result.message, applying ? /To buy after Apply: .*rice 25 g/ : /To buy without applying: .*rice 100 g/);
    if (!applying) assert.doesNotMatch(result.message, /25 g/);
  }
  for (const question of ["How much rice would I need to buy if I apply or skip this purchase?", "What if I apply this purchase? What if I skip it?"]) {
    const compare = await chat.turn(question, { expectedRevision, proposal });
    assert.match(compare.message, /To buy without applying: .*rice 100 g/);
    assert.match(compare.message, /To buy after Apply: .*rice 25 g/);
  }
  const edited = await chat.turn("Also make Friday's dinner for three", { expectedRevision, proposal });
  const partial = await chat.turn("How much rice would I need to buy if I apply the proposal but skip this purchase?",
    { expectedRevision, proposal: edited.proposal.review });
  assert.match(partial.message, /To buy without the purchase: .*rice 200 g/);
  assert.equal(partial.proposal, undefined);
  for (const question of ["What if I apply or skip this purchase?", "What if I skip or apply this purchase?", "What if I apply this purchase? What if I skip it?"]) {
    const compare = await chat.turn(question, { expectedRevision, proposal: edited.proposal.review });
    assert.match(compare.message, /To buy without the purchase: .*rice 200 g/);
    assert.match(compare.message, /To buy after Apply: .*rice 125 g/);
  }
  const whole = await chat.turn("What if I skip the proposal?", { expectedRevision, proposal: edited.proposal.review });
  assert.match(whole.message, /To buy without applying: .*rice 100 g/);
  assert.deepEqual(await saved(), initial.document);
  const applied = await chat.apply(proposal);
  assert.equal(applied.document.state.shoppingPurchases.length, 1);
  assert.deepEqual(applied.document.state.pantry.map(row => row.measure), ["300 g", "75 g"]);
});

test("placing and resizing a batch dinner reopens the consumed purchase on preview and Apply", async () => {
  const chat = await chatFixture();
  let expectedRevision = 0;
  async function commit(message) {
    const turn = await chat.turn(message, { expectedRevision });
    assert.equal(turn.kind, "proposal", turn.message);
    const response = await chat.apply(turn.proposal.review, "commit-" + expectedRevision);
    assert.equal(response.document.revision, ++expectedRevision);
    return response.document.state;
  }
  await commit("Use Garden Soup on Monday and make it 1.5 batches");
  await commit("I bought 750 ml of vegetable stock");
  const cooked = await commit("Mark Monday cooked and deduct stock");
  const [key] = Object.keys(cooked.shoppingChecked);
  assert.equal(cooked.shoppingChecked[key], true);
  const turn = await chat.turn("Use Garden Soup on Tuesday and make it 1.5 batches", { expectedRevision });
  const proposal = turn.proposal.review;
  const answer = await chat.turn("What would I need to buy after that?", { expectedRevision, proposal });
  assert.match(answer.message, /To buy after Apply: .*vegetable stock 750 ml/);
  assert.deepEqual((await saved()).state, cooked);
  const applied = await chat.apply(proposal, "second-soup");
  assert.equal(Boolean(applied.document.state.shoppingChecked[key]), false);
  assert.deepEqual(applied.document.state.shoppingPurchases, cooked.shoppingPurchases);
});

test("Plan chat refreshes unrelated edits and rechecks catalog revision at the atomic claim", async () => {
  const chat = await chatFixture();
  const draft = await chat.turn("Add 100 g rice to the pantry");
  const review = draft.proposal.review;
  assert.equal((await chat.turn("Why that one?", { proposal: review })).clearProposal, false);
  assert.equal((await saved()).revision, 0);

  await post(add("unrelated", 0, { batches: [{ id: "beans", name: "beans", measure: "1 kg" }] }));
  const fresh = await chat.turn("", { proposal: review, refresh: true, expectedRevision: 1 });
  assert.equal(fresh.kind, "proposal"); assert.equal(fresh.proposal.review.expectedRevision, 1);
  assert.notEqual(fresh.proposal.review.digest, review.digest);
  beforeStatement = sql => {
    if (sql.startsWith("INSERT INTO kitchen_command_receipt")) database.prepare("UPDATE recipe_catalog_revision SET revision=revision+1 WHERE id=1").run();
  };
  assert.equal((await chat.apply(fresh.proposal.review)).error.code, "REVIEW_STALE");
  assert.deepEqual((await saved()).state.pantry.map(batch => batch.id), ["beans"]);
});

for (const { scenario, checked, amount } of [
  { scenario: "the remaining shortage changes the row key", checked: false, amount: "20 g" },
  { scenario: "the checked row retains its purchase cycle", checked: true, amount: "1 cup" },
]) test(`a household member's rice purchase clears another member's pending purchase when ${scenario}`, async () => {
  const chat = await chatFixture();
  seedHosted();
  app.household.configureHouseholdRuntime({ ...hostedSettings, HOSTED_RECIPE_SOURCE_IDS: "test-fixtures" });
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

test("restoring chat after a batch was replaced asks again and cannot assign the change to the new batch", async () => {
  const chat = await chatFixture();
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

test("chat review binds its actor and rechecks membership when the receipt is claimed", async () => {
  const chat = await chatFixture();
  seedHosted();
  app.household.configureHouseholdRuntime({ ...hostedSettings, HOSTED_RECIPE_SOURCE_IDS: "test-fixtures" });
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

test("a read-only plan saves exactly the reviewed meals, then concurrent and lost-response retries return the original receipt", async () => {
  const plan = await planFixture();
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

test("reviewed Fill reopens a reappearing purchased shortage on Apply and preserves pending checkmarks", async () => {
  const plan = await planFixture();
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

test("reviewed fills with competing IDs advance only one revision, leaving the other review stale", async () => {
  const plan = await planFixture();
  const { review } = await plan.preview();
  const results = await Promise.all([plan.apply(review, "one"), plan.apply(review, "two")]);
  assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
  assert.equal(results.find(result => result.status === 409).error.code, "REVISION_CONFLICT");
  assert.equal((await saved()).revision, 1);
  assert.equal(database.prepare("SELECT count(*) AS n FROM kitchen_command_receipt").get().n, 1);
});

test("catalog content, metadata and source permission edits at the atomic claim invalidate a plan without saving any meal", async () => {
  const plan = await planFixture();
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
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2030-06-02T13:30:00Z") });
  const plan = await planFixture();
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

test("household authorization scopes the review and a revoked member cannot claim a reviewed plan", async () => {
  const plan = await planFixture();
  seedHosted();
  app.household.configureHouseholdRuntime({ ...hostedSettings, HOSTED_RECIPE_SOURCE_IDS: "test-fixtures" });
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
  t.mock.timers.enable({ apis: ["Date"], now: initial });
  database.function("unixepoch", () => Math.floor(Date.now() / 1000));
  const plan = await planFixture();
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
  const plan = await planFixture();
  seedHosted();
  app.household.configureHouseholdRuntime({ ...hostedSettings, HOSTED_RECIPE_SOURCE_IDS: "test-fixtures" });
  const context = await app.household.requireHousehold(request({}, { user: "member" }));
  const { applyFillEmptyDays, previewFillEmptyDays } = await app.sources.import("app/lib/fill-empty-days-service.ts");
  const original = await previewFillEmptyDays(plan.options, context);
  const first = { commandId: "already-confirmed", review: original.review };
  const savedPlan = await applyFillEmptyDays(first, context);
  const { addDateDays } = await app.sources.import("app/lib/kitchen-state.ts");
  const later = await previewFillEmptyDays({ ...plan.options, week: addDateDays(plan.options.week, 7), expectedRevision: savedPlan.document.revision }, context);
  assert.ok(later.preview.additions.length);

  // Pin the preflight to one millisecond before expiry while SQLite's real
  // clock is past it. Advance the worker clock when the queued SQL executes.
  const dbNow = database.prepare("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now') AS now").get().now;
  const expiry = Date.parse(dbNow) - 1000;
  t.mock.timers.enable({ apis: ["Date"], now: expiry - 1 });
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

test("a source can withdraw photo permission while its dinners remain available to browse, review and save", async () => {
  const plan = await planFixture();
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
