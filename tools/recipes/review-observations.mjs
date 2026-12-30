// Reduce a paired capture to the fields needed for blinded scoring and audit.
// Keep the run key, raw provider logs and kitchen snapshots private.
import assert from "node:assert/strict";
import { createHash, randomInt } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const check = process.argv[2] === "--check";
const [source, destination] = process.argv.slice(check ? 3 : 2);
assert(source && destination, "Provide a comparison directory and a new review directory.");
const hash = data => createHash("sha256").update(data).digest("hex");
const digest = value => hash(JSON.stringify(value));
const read = async (...parts) => JSON.parse(await readFile(join(source, ...parts), "utf8"));
const write = (name, data) => writeFile(join(destination, name), JSON.stringify(data) + "\n", { flag: "wx", mode: 0o600 });
const manifest = await readFile(join(source, "baseline/cases.json"));
assert.equal(hash(manifest), "42962a1d0aceffa53442bf43261cf03c91c5b426038382d9703b9e5a534af30e");
const { pairs } = JSON.parse(manifest);
// Verify the runner that made each capture, even when reviewing an older run.
const revisions = {
  baseline: "3da46f952f259f07ccdb464215705ca6636acf69",
  candidate: "cd616fe08cfd21d10ecd45e0058cdebd6d8f654c",
};
const transcripts = {}, pins = {}, inputs = new Map();

for (const [run, revision] of Object.entries(revisions)) {
  const capture = await read(run, "results.json");
  const events = await read(run, "calls.json");
  const pin = pins[run] = capture.pins;
  assert.equal(pin.revision, revision);
  assert.equal(pin.manifestHash, hash(manifest));
  assert.equal(pin.runnerHash, hash(await readFile(join(source, run, "tools/testing/observations.mjs"))));
  assert.equal(pin.manifestHash, hash(await readFile(join(source, run, "cases.json"))));
  assert.deepEqual(pin.installed.map(model => model.name), ["qwen3.5:9b", "nomic-embed-text:latest"]);
  for (const model of pin.installed) assert.match(model.digest, /^[a-f0-9]{64}$/);
  for (const field of ["installed", "runtime", "platform", "pnpm", "settings", "ollamaVersion", "catalogHash", "runnerHash"]) {
    assert.ok(pin[field]);
    assert.deepEqual(pin[field], pins.baseline[field], field);
  }
  assert.equal(capture.attempts.length, 12);
  assert(events.every(e => e.branch === "setup" || capture.attempts.some(a => a.id === e.branch)));
  transcripts[run] = capture.attempts.map((a, index) => {
    const pair = pairs[Math.floor(index / 2)];
    const { id, request, method, step, visible, state, httpStatus, answerStatus, milliseconds, timingReliable, error } = a;
    assert.equal(id, pair.id + (index % 2 ? "/B" : "/A"));
    const { query, ...common } = request;
    assert.equal(query, pair.branches[index % 2].observation);
    assert.deepEqual(request.history, pair.history);
    assert.equal(request.context.stepEvidenceId, "S" + pair.activeStep);
    assert.equal(step, pair.activeStep);
    assert.equal(a.before.session.step + 1, step);
    assert.equal(a.before.session.method, method);
    assert.deepEqual(a.before.recipe, a.recipe);
    assert.deepEqual(request.pantry, [{ name: "dry rice", quantity: "300 g" }]);
    assert.deepEqual(a.before.recipe.instructions, pair.recipe.steps);
    const snapshotHash = digest(a.before);
    if (!inputs.has(pair.id)) inputs.set(pair.id, { common, snapshotHash });
    assert.deepEqual({ common, snapshotHash }, inputs.get(pair.id), id);
    assert(a.after && Number.isFinite(milliseconds) && milliseconds >= 0);
    assert.deepEqual(Object.keys(state).sort(), ["method", "pantry", "recipe", "remaining", "step"]);
    assert(Object.values(state).every(value => ["same", "changed"].includes(value)));
    assert.equal(Object.values(state).every(value => value === "same"), snapshotHash === digest(a.after));
    assert.equal(typeof timingReliable, "boolean");
    assert(error || (httpStatus === 200 && visible.answer && Array.isArray(visible.changes)));
    assert.deepEqual(a.calls, events.filter(event => event.branch === id));
    const calls = a.calls.map(({ branch, endpoint, model, tool, options, status, cancelled }) => {
      assert(["/api/chat", "/api/embed"].includes(endpoint));
      assert.equal(model, pin.installed[endpoint === "/api/chat" ? 0 : 1].name);
      return { branch, endpoint, model, tool, options, status, cancelled };
    });
    const recipe = { id: a.recipe.id, title: a.recipe.title, instructions: a.recipe.instructions,
      ingredients: a.recipe.ingredients.map(({ name, measure }) => ({ name, measure })) };
    return { id, request, recipe, method, step, visible, state, httpStatus, answerStatus, milliseconds,
      timingReliable, error, withheld: a.withheld ?? false, snapshotHash, afterHash: digest(a.after), calls };
  });
}

// Randomize each pair independently. Both observations from one build stay
// together so a reviewer can check that the decisions actually differ.
const saved = async name => JSON.parse(await readFile(join(destination, name), "utf8"));
const key = check ? await saved("key.json") : {};
const blind = pairs.map((pair, index) => {
  const order = check ? key[pair.id] : randomInt(2) ? ["baseline", "candidate"] : ["candidate", "baseline"];
  assert.deepEqual([...order].sort(), ["baseline", "candidate"]);
  key[pair.id] = order;
  const replies = order.map(run => transcripts[run].slice(index * 2, index * 2 + 2)
    .map(({ visible, error }) => ({ ...visible, error })));
  return { ...pair, replies };
});
if (!check) await mkdir(destination, { mode: 0o700 });
for (const [name, data] of Object.entries({ blind, key, transcripts, pins })) {
  const file = name + ".json";
  if (check) assert.equal(digest(await saved(file)), digest(data), file + " changed");
  else await write(file, data);
}
console.log("Matched 12 requests on both builds. Checked 24 state comparisons and model call logs.");
