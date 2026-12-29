import { readdir } from "node:fs/promises";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const suites = process.argv[2] === "unit" ? ["tests/unit"] : ["tests/unit", "tests/integration/source"];
const files = (await Promise.all(suites.map(async (suite) => {
  const tests = (await readdir(join(root, suite), { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.endsWith(".test.mjs"));
  if (!tests.length) throw new Error(`No source tests found in ${suite}`);
  return tests.map((entry) => join(entry.parentPath, entry.name));
}))).flat().sort();
const child = spawn(process.execPath, ["--test", ...files], { cwd: root, stdio: "inherit" });
child.once("error", (error) => { console.error(error.message); process.exitCode = 1; });
child.once("exit", (code) => { process.exitCode = code ?? 1; });
