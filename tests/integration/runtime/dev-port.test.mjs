import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { test } from "node:test";

test("development startup refuses an app address occupied by another checkout", {
  skip: !process.env.RAG_CHEF_TEST_STATE_DIR,
}, async t => {
  const occupied = createServer();
  await new Promise(resolve => occupied.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => occupied.close(resolve)));
  const { port } = occupied.address();
  const result = spawnSync(process.execPath, [
    "node_modules/vite/bin/vite.js", "dev", "--host", "127.0.0.1", "--port", String(port),
  ], { encoding: "utf8", timeout: 12_000 });
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.ok(result.stderr.includes(`Port ${port} is already in use`), result.stderr);
});
