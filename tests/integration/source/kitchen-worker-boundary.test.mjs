import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createSourceLoader } from "../../../tools/testing/load-source.mjs";

const sources = await createSourceLoader({ name: "kitchen-worker-boundary", externals: { "cloudflare:workers": "export const env = {};" } });
const { handleKitchenRequest } = await sources.import("worker/kitchen-http.ts");
const { localHousehold } = await sources.import("app/lib/household.ts");
after(() => sources.dispose());

const env = { DB: { prepare: () => assert.fail("A rejected request must not touch the kitchen") } };
function post(path, changes = {}, readOnly = false) {
  const envelope = { version: 1, household: localHousehold(), scope: { hosted: false, sourceIds: [] }, input: null, ...changes };
  return handleKitchenRequest(new Request("https://kitchen.internal" + path, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(envelope),
  }), env, readOnly);
}

test("Chef's read-only Kitchen binding rejects commands, full saves and reviewed Apply before storage", async () => {
  for (const path of ["/save", "/command", "/fill/apply", "/plan/apply"]) {
    assert.equal((await post(path, {}, true)).status, 404);
  }
});

test("Kitchen rejects mismatched source settings and foreign household context before reading storage", async () => {
  const mismatch = await post("/read", { scope: { hosted: true, sourceIds: [] } });
  assert.equal(mismatch.status, 503);
  assert.equal((await mismatch.json()).error.code, "service_configuration_mismatch");
  assert.equal((await post("/read", { household: { ...localHousehold(), householdId: "unrelated" } })).status, 400);
});
