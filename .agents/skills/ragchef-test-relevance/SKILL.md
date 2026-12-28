---
name: ragchef-test-relevance
description: Audit RAG Chef tests for blind spots, redundant coverage or excessive execution cost. Use when deciding whether to keep, consolidate, move or remove a test, or proving that a regression test catches a particular bug.
---

# What would break for a cook?

Start with the question the test is meant to settle. For a review, return findings without editing tests, CI or product code. Respect any choice before edits. For a broad audit start with the strongest concrete candidate, and make the inspected scope clear.

## Find the protection

From the repository root, use `git status --short --branch` and `rg --files tests tools/recipes/tests`. Moved suites may be untracked. Check the [runner](../../../tools/testing/run-source.mjs), [isolated modes](../../../tools/testing/run-isolated.mjs), [browser projects](../../../tests/browser/playwright.config.ts), [focused selection](../../../tools/testing/pr-browser-cases.mjs) and [actual CI jobs](../../../.github/workflows/ci.yml) as relevant. Count generated cases, filters and projects separately from files.

Read the full test, fixture, assertions and the path through the real handler to display or persistence. Check overrides in the source loader. For an invalid input, can the cook enter it, submit it and observe a rejection? Ask both questions.

- What could go wrong while this stays green?
- If it disappeared, which specific regression would the remaining tests miss?

Find the strongest overlapping assertion and cite both locations. Match preconditions, action, expected result and failure path. Two rice tests may share arithmetic while only the [Plan Chat browser case](../../../tests/browser/e2e/plan-chat.spec.ts) loses the purchase acknowledgement, reloads and checks for one receipt. Preserve unique recovery, focus, platform, migration and service contracts.

## Prove a disputed claim

Choose one plausible defect and define its expected symptom before running anything. Use trusted synthetic fixtures and disposable copies. Keep the same test, title, inputs and environment for all three runs. Never switch, stash or overwrite the user's files to recreate a bug.

For a top-level Node test using [the source loader](../../../tools/testing/load-source.mjs), use Python 3.9+ with Node and dependencies from [package.json](../../../package.json). Review the exact change first. Pass the previous module as `--alternate /path/to/file` or pipe in a single controlled fault. This example makes a quarter of 200 g come out to 100 g.

```sh
sed 's/remainder ? 0.75 : 0.25/remainder ? 0.75 : 0.5/' app/lib/plan-chat-quantity.ts |
python3 .agents/skills/ragchef-test-relevance/scripts/prove.py \
  --source app/lib/plan-chat-quantity.ts --alternate - \
  --test tests/unit/plan-chat-quantity.test.mjs \
  --name 'a quarter and a quarter less use the existing purchase and distinguish questions from edits' \
  --expect '100 g'
```

[The helper](scripts/prove.py) runs only local source tests. It copies present Git-listed and untracked source inputs into fresh directories, shares installed dependencies and checks one exact title. Use only reviewed code. For a browser test, use separate disposable copies containing the reviewed source, untracked inputs, tests and locked dependencies. Run the same `pnpm test:e2e plan-chat.spec.ts --project=desktop -g 'lost purchase acknowledgement'` or equivalent isolated command in each. Keep personal data, port 3000, keys and saved databases out.

Require pass → **the predicted failure** → pass. Inspect the failing assertion. A skip, no match, setup error or timeout is inconclusive. A green middle run can expose a blind spot. Label injected faults separately from reproduced historical bugs. For a proposed deletion, check whether the remaining test also catches that defect.

## Recommend one change at a time

Give file and line, the protected behavior, remaining gap, replacement coverage, execution savings and verdict. Keep unique coverage. Consolidate equivalent cases. Move pure logic down only if UI wiring stays covered. Remove only when the lost protection is understood. State when no cut is justified.

Use actual project and full-title results under `output/playwright/` when available. Distinguish configured executions from measured durations and CI wall time. Report skips, failures and retries. `pnpm test:pr` is a focused local selection. After an authorized change, rerun affected cases and neighbors, check the before/after inventory and run that selection if a listed case changed. A stale title can silently miss a Playwright filter.
