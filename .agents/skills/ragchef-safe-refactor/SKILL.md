---
name: ragchef-safe-refactor
description: Plan, perform or review behavior-preserving extractions across RAG Chef components, hooks and shared TypeScript modules. Use for architecture changes that may affect persistence, retries, source loaders or browser flows.
---

# Extract one responsibility safely

Start with `git status --short --branch`. Check untracked files as well as the diff, especially under `tests/`. Preserve existing work. Read the [architecture handoff](../../../docs/architecture-refactor-handoff.md) for ownership and verification rules, then check current callers and [package scripts](../../../package.json). The completed roadmap is historical. Follow the scope of the current request.

## Decide what must stay together

Trace one success and one interruption or rejection through the current code. If a behavior lacks coverage, capture it in a focused test before moving it. For a review or plan, describe the risk and relevant checks without changing the application.

| Area | Preserve | Example isolated specs |
| --- | --- | --- |
| Cooking and completion | One progress owner, recoverable meal before cleanup, matching session only, return focus | `cooking-resume.spec.ts`, `dinner-rejections.spec.ts` |
| Pantry and shopping | Pinned review order with live eligibility, explicit Unsorted, separate Bought and purchase steps | `pantry-upkeep.spec.ts`, `pantry-locations.spec.ts`, `dinner-shopping.spec.ts` |
| Revision conflicts and retries | Keep mutable revision refs and write queue together. Retry the same command after a lost response. | `command-retries.spec.ts`, plus hosted and offline checks |
| Quantities and recipe evidence | Stored precision, ingredient identity, allocation order, original evidence positions and text | `pantry-semantics.spec.ts`, `dinner-shopping.spec.ts`, `cooking-pipeline.spec.ts` |

For shared modules, check public exports, type-only imports and cycles. Source tests use [createSourceLoader](../../../tools/testing/load-source.mjs). Retain any test overrides that observe allocation or control React. The [RAG](../../../tools/recipes/evaluate-rag.mjs) and [relevance](../../../tools/recipes/evaluate-relevance.mjs) runners transpile explicit module lists. Check both when moving runtime dependencies. Verify module loading separately from live model quality.

## Verify an implementation

Run from the repository root. Use disposable runners and synthetic fixtures. Keep the personal kitchen on port 3000, saved databases and recipe catalog untouched.

After each extraction, run `pnpm typecheck`, `pnpm lint`, `pnpm test` and the affected isolated specs before continuing. For example, after changing shared quantity code run `pnpm test:e2e dinner-shopping.spec.ts pantry-semantics.spec.ts`. Check [contributing guidance](../../../CONTRIBUTING.md) for area-specific verification. At a significant milestone run the [full matrix](../../../docs/architecture-refactor-handoff.md#repeating-the-full-matrix) and compare it with [current CI](../../../.github/workflows/ci.yml).

Inspect each run’s `output/playwright/` artifacts. Check report errors, expected projects, failures, skips, flaky results and retries. Both setup projects have separate reports. For sharded runs, compare file, line, title and project to catch duplicates or omissions. Keep focused and full counts separate. If a run times out, record the original outcome, investigate and verify the whole affected selection again without hiding failures through retries.

Finish with a working tree review, including new files. Record behavior changes, any unverified paths and the report locations in the requested summary or handoff.
