// Usage: node tools/recipes/compare-observations.mjs <cases.json> <new-output-directory>
// Requires Node 22, pnpm, both git revisions, and local Ollama. No kitchen or
// environment files are copied. Each revision supplies its own locked runtime.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const revisions = {
  baseline: "3da46f952f259f07ccdb464215705ca6636acf69",
  candidate: "cd616fe08cfd21d10ecd45e0058cdebd6d8f654c",
};
const expected = "42962a1d0aceffa53442bf43261cf03c91c5b426038382d9703b9e5a534af30e";
const chat = "qwen3.5:9b";
const embed = "nomic-embed-text:latest";
const upstream = "http://127.0.0.1:11434";
const hash = value => createHash("sha256").update(value).digest("hex");
const json = value => JSON.stringify(value, null, 2) + "\n";
const read = path => readFile(path, "utf8");
const date = "2026-10-26";
const settings = { OLLAMA_CHAT_MODEL: chat, OLLAMA_EMBED_MODEL: embed };
const self = fileURLToPath(import.meta.url);

// Only synthetic fixture rows go into the disposable catalog. The runner's
// original fixture serializer handles quoting, section ordering and source IDs.
function recipes(pairs) {
  return pairs.map(({ recipe }, index) => ({
    id: "fixture-" + (index + 1), title: recipe.title, instructions: recipe.steps,
    tags: [], servings: 1,
    ingredients: recipe.ingredients.map(line => {
      const [, measure, name] = line.match(/^([0-9¼½]+(?: (?:g|ml|tbsp|tsp|slices))?) (.+)$/);
      return { measure, name };
    }),
  }));
}

async function models() {
  const get = async path => (await fetch(upstream + path, { signal: AbortSignal.timeout(5000) })).json();
  const { models } = await get("/api/tags");
  const installed = [chat, embed].map(name => {
    const { digest } = models.find(row => row.name === name);
    assert.match(digest, /^[a-f0-9]{64}$/);
    return { name, digest };
  });
  return { installed, ollamaVersion: (await get("/api/version")).version };
}

async function forwardingLogger() {
  const events = [];
  let branch = "setup";
  const server = createServer(async (req, res) => {
    const endpoint = new URL(req.url, upstream).pathname;
    if (endpoint.startsWith("/branch/")) {
      branch = endpoint.slice(8);
      res.end(json(events.filter(entry => entry.branch === branch)));
      return;
    }
    const call = { branch, endpoint, started: new Date().toISOString() };
    events.push(call);
    const abort = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) {
        call.cancelled = true;
        abort.abort();
      }
    });
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const raw = Buffer.concat(chunks);
      if (raw.length) {
        const payload = JSON.parse(raw);
        call.model = payload.model;
        if (endpoint === "/api/chat") {
          const prompt = payload.messages.at(-1).content;
          call.tool = "answer";
          try {
            if (prompt.startsWith("{")) call.tool = JSON.parse(prompt).task ?? call.tool;
          } catch {
            // Free text prompts must still be forwarded byte for byte.
          }
          call.options = payload.options;
        } else call.tool = "embedding";
      }
      const reply = await fetch(upstream + req.url, {
        method: req.method, body: raw.length ? raw : undefined, redirect: "error",
        headers: { "content-type": "application/json" }, signal: abort.signal,
      });
      call.status = reply.status;
      res.writeHead(reply.status, { "content-type": reply.headers.get("content-type") ?? "application/json" });
      res.end(Buffer.from(await reply.arrayBuffer()));
    } catch (error) {
      call.error = error.name;
      res.writeHead(502).end();
    }
  });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  return { server, events, url: "http://127.0.0.1:" + server.address().port };
}

function replaceOnce(source, from, to) {
  assert.equal(source.split(from).length, 2);
  return source.replace(from, to);
}

async function prepare(root, revision, pairs, source, manifest, pins) {
  await mkdir(root, { mode: 0o700 });
  const archive = execFileSync("git", ["archive", revision], { maxBuffer: 200 * 1024 * 1024 });
  execFileSync("tar", ["-xf", "-"], { cwd: root, input: archive });
  execFileSync("pnpm", ["install", "--offline", "--frozen-lockfile"], { cwd: root, stdio: "inherit" });
  const tools = join(root, "tools/testing");
  const runner = await read(join(tools, "run-isolated.mjs"));
  const fixtures = await read(join(tools, "fixtures.mjs"));
  const fixture = replaceOnce(fixtures, "[...fixtureRecipes, ...groundingRecipes, ...(journeys ? journeyRecipes : [])]", JSON.stringify(recipes(pairs)));
  // Keep the archived code intact. Adapt the isolated runner's entry points
  // via new files only. All four built workers receive the same proxy URL.
  let isolated = replaceOnce(runner, 'from "./fixtures.mjs"', 'from "./observation-fixtures.mjs"');
  isolated = replaceOnce(isolated, 'stub?.url ?? "http://127.0.0.1:11434"', "process.env.OBSERVATION_PROXY");
  isolated = replaceOnce(isolated, "OLLAMA_BASE_URL: ollamaURL,", "OLLAMA_BASE_URL: ollamaURL, ..." + JSON.stringify(settings) + ",");
  isolated = replaceOnce(isolated, '"tools/recipes/evaluate-journeys.mjs"', '"tools/testing/observations.mjs", ' + JSON.stringify(root));
  await writeFile(join(tools, "observation-fixtures.mjs"), fixture);
  await writeFile(join(tools, "isolate-observations.mjs"), isolated);
  await writeFile(join(tools, "observations.mjs"), source);
  await writeFile(join(root, "cases.json"), manifest);
  await writeFile(join(root, "pins.json"), json({
    ...pins, revision, archiveHash: hash(archive), lockHash: hash(await read(join(root, "pnpm-lock.yaml"))),
    runnerHash: hash(source), isolatedHash: hash(isolated), fixtureHash: hash(fixture), manifestHash: hash(manifest),
    runtime: process.version, platform: process.platform + "-" + process.arch,
    pnpm: execFileSync("pnpm", ["--version"], { encoding: "utf8" }).trim(), settings,
  }));
}

async function run(root) {
  const proxy = await forwardingLogger();
  const log = join(root, "calls.json");
  try {
    const child = spawn(process.execPath,
      ["tools/testing/isolate-observations.mjs", "journeys"], {
        cwd: root, env: { ...process.env, OBSERVATION_PROXY: proxy.url }, stdio: "inherit",
      });
    const exit = await new Promise(done => child.once("exit", done));
    assert.equal(exit, 0);
    const result = JSON.parse(await read(join(root, "results.json")));
    assert.deepEqual(await models(), { installed: result.pins.installed, ollamaVersion: result.pins.ollamaVersion });
    assert(proxy.events.some(row => row.branch === "setup" && row.endpoint === "/api/embed" && row.status === 200));
    for (const attempt of result.attempts) {
      assert.deepEqual(attempt.calls, proxy.events.filter(row => row.branch === attempt.id));
    }
    return result;
  } finally {
    proxy.server.close();
    await writeFile(log, json(proxy.events));
  }
}

async function compare() {
  const smoke = process.argv[2] === "--smoke";
  const [path, destination] = process.argv.slice(smoke ? 3 : 2);
  const manifest = await read(path);
  const { pairs } = JSON.parse(manifest);
  if (!smoke) {
    assert.equal(hash(manifest), expected);
    assert.equal(pairs.length, 6);
    assert(new Set(pairs.map(pair => pair.technique)).size >= 3);
  } else assert.notEqual(hash(manifest), expected);
  const root = resolve(destination);
  await mkdir(root, { mode: 0o700 });
  const source = await read(self);
  const pins = await models();
  for (const [name, revision] of Object.entries(revisions)) {
    await prepare(join(root, name), revision, pairs, source, manifest, pins);
  }
  const baseline = await run(join(root, "baseline"));
  const candidate = await run(join(root, "candidate"));
  for (const [index, attempt] of baseline.attempts.entries()) {
    const other = candidate.attempts[index];
    assert.equal(attempt.id, other.id);
    assert.deepEqual(attempt.request, other.request);
    assert.deepEqual(attempt.before, other.before);
  }
  assert.equal(candidate.attempts.length, baseline.attempts.length);
  console.log("Matched", baseline.attempts.length, "requests and starting snapshots.");
}

if (process.env.RAG_CHEF_JOURNEY_ISOLATED === "1") await evaluate(process.argv[2]);
else await compare();

async function evaluate(root) {
  const { createSourceLoader } = await import("./load-source.mjs");
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const loader = await createSourceLoader({ name: "observations" });
  const pins = JSON.parse(await read(join(root, "pins.json")));
  const { pairs } = JSON.parse(await read(join(root, "cases.json")));
  const base = process.env.RAG_CHEF_TEST_BASE_URL;
  const proxy = process.env.OLLAMA_BASE_URL;
  const attempts = [];
  const persist = () => writeFile(join(root, "results.json"), json({ pins, attempts }));
  const api = (path, body) => fetch(base + path, {
    method: body === undefined ? "GET" : path === "/api/kitchen" ? "PUT" : "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body), signal: AbortSignal.timeout(path === "/api/chef" ? 150000 : 15000),
  });
  const get = async path => {
    const reply = await api(path);
    assert.equal(reply.status, 200);
    return reply.json();
  };
  const mark = async id => (await fetch(proxy + "/branch/" + id)).json();
  try {
    const { buildChefRequest, buildCookingContext } = await loader.import("app/lib/chef-request.ts");
    const { createCookingSession } = await loader.import("app/lib/cooking-session.ts");
    const { instructionSections } = await loader.import("app/lib/recipe-instructions.ts");
    const { createPlannedMeal } = await loader.import("app/lib/kitchen-state.ts");
    const { DEFAULT_COOKING_PROFILE: profile } = await loader.import("app/lib/kitchen-types.ts");
    const { ChefAnswerContent } = await loader.import("app/components/CookingTechniqueReferences.tsx");
    const catalog = await get("/api/recipes/catalog");
    const catalogRecipes = catalog.recipes;
    assert.equal(catalogRecipes.length, pairs.length);
    pins.catalogHash = hash(json(catalogRecipes));
    for (const name of ["server", "chef", "catalog", "kitchen"]) {
      const { vars } = JSON.parse(await read("dist/" + name + "/wrangler.json"));
      assert.equal(vars.OLLAMA_BASE_URL, proxy);
      for (const [key, value] of Object.entries(settings)) assert.equal(vars[key], value);
    }
    for (const [index, pair] of pairs.entries()) {
      const recipe = catalogRecipes.find(row => row.id === "fixture-" + (index + 1));
      assert.equal(recipe.title, pair.recipe.title);
      assert.deepEqual(recipe.instructions, pair.recipe.steps);
      assert.deepEqual(recipe.ingredients.map(row => row.measure + " " + row.name), pair.recipe.ingredients);
      const [method] = instructionSections(recipe);
      assert.deepEqual(method.steps, pair.recipe.steps);
      const meal = createPlannedMeal(date, recipe, true, { id: "meal-" + (index + 1) });
      const session = createCookingSession(recipe, method.steps, method.title, meal);
      session.id = "session-" + (index + 1);
      session.step = pair.activeStep - 1;
      const state = { schemaVersion: 2, pantry: [{ id: "stock-1", name: "dry rice", measure: "300 g" }], meals: { [date]: meal }, shoppingChecked: {}, migratedLegacy: true };
      const current = await get("/api/kitchen");
      const save = await api("/api/kitchen", { revision: current.revision, state });
      assert.equal(save.status, 200);
      const snapshot = async () => {
        const kitchen = await get("/api/kitchen");
        const source = (await get("/api/recipes/catalog")).recipes.find(row => row.id === recipe.id);
        return { revision: kitchen.revision, state: kitchen.state, recipe: source, session: structuredClone(session) };
      };
      let fingerprint;
      for (const [offset, branch] of pair.branches.entries()) {
        const id = pair.id + "/" + (offset ? "B" : "A");
        const before = await snapshot();
        assert.deepEqual(before.state, state);
        const query = branch.observation;
        const override = await buildCookingContext(session, query, date);
        const input = {
          query, override, today: date, pantry: state.pantry, profile, meals: state.meals,
          settings: { provider: "ollama", ollamaModel: chat }, catalogRecipes,
          kitchenRevision: before.revision, pinnedRecipe: recipe, chefMealDate: date,
          chefResult: null, chefTurns: [], refinements: [], cookingSession: session,
        };
        const { cookingScope } = await buildChefRequest(input);
        const { body: request } = await buildChefRequest({ ...input, chefTurns: [{
          cookingScope, query: pair.history[0].content, answer: pair.history[1].content,
        }] });
        assert.deepEqual(request.history, pair.history);
        assert.deepEqual(request.pantry, [{ name: "dry rice", quantity: "300 g" }]);
        assert.equal(request.query, branch.observation);
        assert(!Object.keys(branch).filter(key => key !== "observation").some(key => JSON.stringify(request).includes('"' + key + '"')));
        assert.equal(request.context.stepEvidenceId, "S" + pair.activeStep);
        assert.equal(request.context.methodStep.number, pair.activeStep);
        const shared = { ...request };
        delete shared.query;
        const sharedHash = hash(json({ shared, before }));
        if (offset) assert.equal(sharedHash, fingerprint);
        fingerprint = sharedHash;
        const attempt = {
          id, request, recipe, method: method.title, step: pair.activeStep, sharedHash,
          before, after: null, response: null, httpStatus: null, answerStatus: null,
          visible: { answer: null, tip: null, changes: [] }, withheld: null, error: null,
          state: { recipe: "unknown", method: "unknown", step: "unknown", pantry: "unknown", remaining: "unknown" },
        };
        attempts.push(attempt);
        await mark(id);
        const started = performance.now();
        let lastTick = started, largestGap = 0;
        const timer = setInterval(() => {
          const now = performance.now();
          largestGap = Math.max(largestGap, now - lastTick);
          lastTick = now;
        }, 1000);
        try {
          const reply = await api("/api/chef", request);
          attempt.httpStatus = reply.status;
          attempt.response = await reply.json();
        } catch (error) {
          attempt.error = error.name;
        } finally {
          clearInterval(timer);
          const end = performance.now();
          attempt.milliseconds = Math.round(end - started);
          attempt.timingReliable = Math.max(largestGap, end - lastTick) < 10000;
          attempt.calls = await mark(id);
          await mark("setup");
          await persist();
        }
        const result = attempt.response;
        if (result) {
          attempt.answerStatus = result.answerStatus ?? null;
          attempt.withheld = result.answerStatus === "unverified";
          if (attempt.httpStatus !== 200) attempt.error = result.error?.message ?? "HTTP " + attempt.httpStatus;
          else if (result.resolvedContext?.stepEvidenceId !== override.stepEvidenceId) attempt.error = "Reply hidden by step gate";
          else {
            const markup = renderToStaticMarkup(createElement(ChefAnswerContent, { result }));
            const text = value => value?.replaceAll("&amp;", "&").replaceAll("&#x27;", "'")
              .replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">") ?? null;
            attempt.visible = {
              answer: text(markup.match(/<p class="step-explanation">(.*?)<\/p>/s)?.[1]),
              tip: text(markup.match(/<strong>Chef tip<\/strong><p>(.*?)<\/p>/s)?.[1]),
              changes: result.chefChanges,
            };
            if (!attempt.visible.answer) attempt.error = "No visible cooking answer";
          }
        }
        try {
          const after = await snapshot();
          attempt.after = after;
          const same = (a, b) => hash(json(a)) === hash(json(b)) ? "same" : "changed";
          const rest = ({ state, revision }) => {
            const remaining = { ...state };
            delete remaining.pantry;
            return { remaining, revision };
          };
          attempt.state = {
            recipe: same([before.recipe, before.state.meals[date]?.recipe], [after.recipe, after.state.meals[date]?.recipe]),
            method: same([before.session.method, before.session.instructions], [after.session.method, after.session.instructions]),
            step: same(before.session.step, after.session.step),
            pantry: same(before.state.pantry, after.state.pantry), remaining: same(rest(before), rest(after)),
          };
        } catch (error) {
          attempt.stateError = error.name;
        }
        await persist();
        console.log(id, attempt.httpStatus, attempt.milliseconds);
      }
    }
  } finally {
    await loader.dispose();
  }
}
