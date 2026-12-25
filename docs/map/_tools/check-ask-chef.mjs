// The shared checkout has different files at many of the same paths.
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fingerprintApplication, fingerprintFiles } from "../../../tools/recipes/evaluation-fingerprints.mjs";

const pages = ["processes/ask-chef.md", "objects/cooking-question.md", "objects/chef-answer.md", "effects/ask-chef.md"];
const docs = await Promise.all(pages.map(page => readFile(new URL("../" + page, import.meta.url), "utf8")));
const [, branch, base] = docs[0].match(/^base: ([^@\s]+)@([a-f0-9]+)$/m);
const trees = execFileSync("git", ["worktree", "list", "--porcelain", "-z"], {
  cwd: new URL("../", import.meta.url), encoding: "utf8",
}).split("\0\0").map(record => record.split("\0"));
const targets = trees.filter(tree => tree.includes("branch refs/heads/" + branch));
if (targets.length !== 1) {
  console.error(`Expected one worktree for ${branch}, found ${targets.length}. Check git worktree list.`);
  process.exit(1);
}
const root = targets[0][0].slice("worktree ".length);
const head = targets[0][1].slice("HEAD ".length);
console.log(branch, root, head);
if (!head.startsWith(base)) {
  console.error("The base commit changed. Review the map against the current checkout.");
  process.exitCode = 1;
}

// Extract code locations and test paths without running any commands from the docs.
const files = new Map();
for (const doc of docs) {
  for (const [, path, line] of doc.matchAll(/\b((?:app|worker|tests)\/[\w/-]+(?:\.test|\.spec)?\.(?:tsx?|mjs))\b(?::(\d+))?/g)) {
    if (!files.has(path)) files.set(path, (await readFile(join(root, path), "utf8")).split("\n"));
    if (line && !files.get(path)[Number(line) - 1]?.trim()) {
      console.error(`Missing referenced line ${path}:${line}`);
      process.exitCode = 1;
    }
  }
}
const tests = [...files.keys()].filter(path => path.startsWith("tests/"));
const app = await fingerprintApplication(root);
const checks = await fingerprintFiles(root, tests);
for (const [key, digest] of [["application", app.sha256], ["tests", checks.sha256]]) {
  if (!docs[0].split("\n").includes(key + ": " + digest)) {
    console.error(`Review changed ${key} before relying on the map. Current SHA-256 ${digest}`);
    process.exitCode = 1;
  }
}
if (!process.exitCode) console.log(`Matched the mapped application and ${tests.length} test files. Checked locations in ${files.size} files.`);
