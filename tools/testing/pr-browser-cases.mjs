import assert from "node:assert/strict";

export const prBrowserCases = {
  e2e: [
    ["desktop", "dinner-candidates.spec.ts", "Pantry estimates reserve saved dinners and preserve picks and portions when changing dinner day"],
    ["desktop", "dinner-shopping.spec.ts", "shopping for a pantry pick exports the visible weekly totals and returns to cook with the purchased amount"],
    ["desktop", "dinner-shopping.spec.ts", "an open dinner purchase cannot add a checked ingredient reassigned to another dinner"],
    ["desktop", "dinner-shopping.spec.ts", "shopping review keeps duplicate recipe lines and a shared weekly row tied to the chosen dinner"],
    ["desktop", "dinner-flow.spec.ts", "finish review keeps one dialog, cancellation and reload preserve timer and source step"],
    ["desktop", "dinner-flow.spec.ts", "Plan identifies the same batches as Pantry Details and undo restores both"],
    ["desktop", "dinner-flow.spec.ts", "changed pantry deductions require a fresh choice after a reviewed batch is replaced"],
    ["desktop", "command-retries.spec.ts", "a lost stocktake response retries the same command after reload and retains later remote edits"],
    ["desktop", "chef.spec.ts", "Chef evidence quotes approved source records and keeps ingredient quantities intact"],
    ["desktop", "chef-journey.spec.ts", "unverified model details are withheld while original recipe evidence remains available"],
    ["desktop", "cooking-pipeline.spec.ts", "numbered source directions keep their canonical step evidence IDs in cooking help"],
    ["desktop", "kitchen.spec.ts", "allergy aliases and diet conflicts agree across browsing, planning and Chef"],
    ["mobile", "pantry-drafts.spec.ts", "reordering same-name drafts retains their placements while an inserted batch uses its default"],
    ["mobile", "dinner-shopping.spec.ts", "entering shopping from a scrolled dinner focuses the meal and shows both scopes and the first item"],
    ["mobile", "shopping-checkoff.spec.ts", "a pointer check at 320 px keeps Undo and the next grocery reachable at the original scroll position"],
  ],
  smoke: [
    ["webkit", "browser-smoke.spec.ts", "saved dinner and timer survive a real offline shell reload"],
  ],
  hosted: [
    ["desktop", "hosted.spec.ts", "hosted pantry stocktake updates the shared household and dinner shopping history stays private"],
  ],
  "hosted-dev": [
    ["desktop", "hosted.spec.ts", "anonymous pages hide kitchens and protected APIs reject anonymous access"],
  ],
  setup: [
    ["desktop", "first-run.spec.ts", "fresh installation recovers from setup failure and reaches dinner without AI"],
  ],
};

export function prTestList(cases) {
  return cases.map(([project, file, title]) => `[${project}] › ${file} › ${title}`);
}

// Playwright accepts a test list even when some of its entries no longer match.
export function verifyPrBrowserResults(cases, report) {
  const ran = [];
  function visit(suite, parents) {
    for (const spec of suite.specs ?? []) {
      const title = [...parents, spec.title].join(" › ");
      for (const test of spec.tests) {
        assert.deepEqual(test.results.map(result => result.status), ["passed"], `${test.projectName}: ${title}`);
        ran.push([test.projectName, spec.file, title]);
      }
    }
    for (const child of suite.suites ?? []) visit(child, [...parents, child.title]);
  }
  for (const suite of report.suites) visit(suite, []);
  assert.deepEqual(prTestList(ran).sort(), prTestList(cases).sort(), "The PR gate must execute every selected case on its assigned project.");
}
