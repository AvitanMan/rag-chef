import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createSourceLoader } from "../../../tools/testing/load-source.mjs";

// Run the real request hook, including cleanup on a step change, with controlled
// render scheduling and a disposable Chef boundary.
const sources = await createSourceLoader({ name: "cooking-advice", externals: { react: `
let slots = [], cursor, changed;
export function reset() { for (const slot of slots) slot?.cleanup?.(); slots = []; }
export function render(fn) {
  let result;
  do { cursor = 0; changed = false; result = fn(); } while (changed);
  return result;
}
export function useState(value) {
  const i = cursor++;
  const slot = slots[i] ??= { value };
  return [slot.value, update => {
    slot.value = typeof update === "function" ? update(slot.value) : update;
    changed = true;
  }];
}
export const useRef = current => useState({ current })[0];
export const useCallback = fn => fn;
export const useMemo = fn => fn();
export function useEffect(fn, deps) {
  const i = cursor++, old = slots[i];
  if (!old || deps.some((d, j) => !Object.is(d, old.deps[j]))) {
    old?.cleanup?.();
    slots[i] = { deps, cleanup: fn() };
  }
}
` }, overrides: { "app/lib/app-session.tsx": "export const api = {}; export const useAppSession = () => api;" } });
const { render, reset } = await sources.import("react");
after(async () => { reset(); await sources.dispose(); });
const { api } = await sources.import("app/lib/app-session");
const { useChefRequest } = await sources.import("app/lib/use-chef-request");
const { createCookingSession, writeCookingSession } = await sources.import("app/lib/cooking-session");
const { createPlannedMeal } = await sources.import("app/lib/kitchen-state");
const { serializeKitchenBackup } = await sources.import("app/lib/kitchen-backup");

const today = "2026-10-19";
const recipe = {
  id: "rice", title: "Rice", image: null, category: "Dinner", cuisine: "", tags: [], servings: 2,
  source: { name: "Test kitchen", url: "https://example.test" }, sourceUrl: "https://example.test/rice",
  ingredients: [{ name: "rice", measure: "200 g" }],
  instructions: ["Alternate method.", "Rinse.", "Simmer for ten minutes.", "Rest for five minutes.", "Serve."],
};
const meal = createPlannedMeal(today, recipe, true, { id: "monday" });
const another = createPlannedMeal("2026-10-20", recipe, true, { id: "tuesday" });
const session = { ...createCookingSession(recipe, recipe.instructions.slice(1), "Stove", meal), step: 1 };
const next = { ...session, step: 2 };

function setup() {
  reset();
  const state = { schemaVersion: 2, migratedLegacy: true, shoppingChecked: {}, pantry: [], meals: { [today]: meal, [another.date]: another } };
  const kitchenRef = { current: { state, saveState: "saved", getRevision: () => 4 } };
  const requests = [];
  const show = cookingSession => render(() => useChefRequest({
    state, cookingSession, kitchenRef, today, catalogRecipes: [recipe], pinnedRecipe: recipe, chefMealDate: today,
    settings: { provider: "ollama", ollamaModel: "local" }, onDiscussion() {}, mergeChefMetadata() {},
  }));
  function ask(active, query, respond = data => Response.json(data)) {
    api.fetch = async (url, options) => {
      assert.equal(url, "/api/chef");
      const { context, history } = JSON.parse(options.body);
      requests.push({ context, history });
      const id = context.stepEvidenceId;
      return respond({
        resolvedContext: context, generation: "catalog_fallback", answerStatus: "answered",
        verification: { status: "not_required", checkedSentenceCount: 0 }, answer: "Reply to " + query,
        sourceFacts: [{ recipeId: recipe.id, evidenceId: id, fact: id && recipe.instructions[Number(id.slice(1)) - 1] }],
        citations: [{ recipeId: recipe.id, title: recipe.title, sourceName: recipe.source.name, sourceUrl: recipe.sourceUrl }],
        recipes: [recipe], chefChanges: [], recommendations: [], warnings: [],
      }, options.signal);
    };
    return show(active).askChef(query, { cooking: active });
  }
  return { show, ask, state, requests };
}

test("only the latest checked or exact source-backed answer for the displayed step advances, independently of the new answer", async () => {
  const { show, ask, state, requests } = setup();
  const backup = () => serializeKitchenBackup(state, today + "T12:00:00.000Z");
  const before = backup(), progress = JSON.stringify(session);
  await ask(session, "First question");
  await ask(session, "Latest verified question", data => Response.json({ ...data, generation: "ai",
    verification: { status: "checked", checkedSentenceCount: 1 } }));
  for (const invalid of [
    { answerStatus: "needs_clarification" }, { answerStatus: "unsupported" }, { answerStatus: "unverified" },
    { verification: undefined }, { verification: { status: "rejected" } }, { verification: { status: "unavailable" } },
    { generation: "ai" }, { citations: [] }, { sourceFacts: [{ recipeId: recipe.id, evidenceId: "S3", fact: "Wrong step." }] },
  ]) await ask(session, "Unusable", data => Response.json({ ...data, ...invalid }));
  await ask(session, "What is step 3?");
  await ask(session, "Wrong dinner", data => Response.json({ ...data, resolvedContext: { ...data.resolvedContext, mealId: another.id } }));
  await ask(session, "Failed", () => Response.json({ error: { message: "Offline" } }, { status: 503 }));
  assert.equal(show(session).chefError.message, "Offline");
  assert.equal(show(session).earlierAdvice, undefined);
  const pending = Promise.withResolvers(), started = Promise.withResolvers();
  const cancelled = ask(session, "Cancelled", (data, signal) => { started.resolve({ data, signal }); return pending.promise; });
  const { data, signal } = await started.promise;
  show(session).cancelChef();
  assert.equal(signal.aborted, true);
  pending.resolve(Response.json(data));
  await cancelled;

  const count = requests.length;
  const earlier = show(next).earlierAdvice;
  assert.equal(earlier.question, "Latest verified question");
  assert.equal(earlier.step, 1);
  assert.equal(earlier.reply.answer, "Reply to Latest verified question");
  assert.deepEqual(earlier.reply.sourceFacts, [{ recipeId: "rice", evidenceId: "S3", fact: recipe.instructions[2] }]);
  assert.equal(earlier.reply.citations[0].sourceUrl, recipe.sourceUrl);
  assert.equal(show({ ...next, timerLabel: "Rice" }).earlierAdvice, earlier);
  assert.equal(requests.length, count);
  await ask(next, "Current question");
  assert.equal(show(next).chefResult.answer, "Reply to Current question");
  assert.equal(show(next).earlierAdvice, earlier);
  const last = show({ ...next, step: 3 }).earlierAdvice;
  assert.equal(last.question, "Current question");
  assert.equal(last.reply.sourceFacts[0].evidenceId, "S4");
  assert.equal(writeCookingSession({ getItem: () => null, setItem() {} }, null, session).stored, progress);
  assert.equal(backup(), before);
});

test("an adjacent step can recall a streamed source answer even if the optional tip is cancelled", async () => {
  const { show, ask } = setup();
  const started = Promise.withResolvers();
  const request = ask(session, "Streamed", data => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode(JSON.stringify(data) + "\n")); },
    pull() { started.resolve(); },
  }), { headers: { "content-type": "application/x-ndjson" } }));
  await started.promise;
  await new Promise(setImmediate);
  assert.equal(show(session).chefResult.checkingTip, true);
  const earlier = show(next).earlierAdvice;
  await request;
  assert.equal(earlier.question, "Streamed");
  assert.equal(earlier.reply.cookingTip, undefined);
  assert.equal(show(next).chefResult, null);
});

test("exit, replacement, method changes, completion and non-adjacent navigation forget advice even after returning", async () => {
  for (const destination of [null, { ...next, id: "new-session" }, { ...next, method: "Oven" },
    { ...next, plannedMeal: another }, session, { ...next, step: 3 }]) {
    const { show, ask } = setup();
    await ask(session, "Private question");
    assert.equal(show(next).earlierAdvice.question, "Private question");
    assert.equal(show(destination).earlierAdvice, undefined);
    assert.equal(show(next).earlierAdvice, undefined);
  }
  const { show, ask, state, requests } = setup();
  await ask(session, "Before exit");
  assert.equal(show(null).chefResult, null);
  assert.deepEqual(show(null).chefTurns, []);
  await ask(session, "After resuming");
  assert.deepEqual(requests.at(-1).history, []);
  state.meals = { ...state.meals, [today]: { ...meal, status: "cooked" } };
  assert.equal(show(next).earlierAdvice, undefined);
  assert.equal(show(next).chefResult, null);
  assert.deepEqual(show(next).chefTurns, []);
});

test("exit clears questions asked after the saved dinner was completed elsewhere", async () => {
  const { show, ask, state, requests } = setup();
  state.meals = { ...state.meals, [today]: { ...meal, status: "cooked" } };
  await ask(session, "How long should it simmer?");
  await ask(session, "And then?");
  assert.equal(show(session).chefTurns.length, 2);
  const exited = show(null);
  assert.equal(exited.chefResult, null);
  assert.deepEqual(exited.chefTurns, []);
  await ask(session, "After resuming");
  assert.deepEqual(requests.at(-1).history, []);
});

test("opening and closing cooking without asking leaves the planning discussion alone", async () => {
  const { show, ask } = setup();
  await ask(null, "How much rice for dinner?");
  const planning = show(null);
  assert.equal(planning.chefTurns.length, 1);
  show(session);
  const exited = show(null);
  assert.deepEqual(exited.chefTurns, planning.chefTurns);
  assert.equal(exited.chefResult, planning.chefResult);
});

test("recall leads with the displayed step and preserves its supporting recipe lines", async () => {
  const { show, ask } = setup();
  const other = { recipeId: recipe.id, evidenceId: "S2", fact: recipe.instructions[1] };
  await ask(session, "What did I do before this?", data =>
    Response.json({ ...data, sourceFacts: [other, ...data.sourceFacts] }));
  const earlier = show(next).earlierAdvice;
  assert.deepEqual(earlier.reply.sourceFacts.map(item => item.evidenceId), ["S3", "S2"]);
});
