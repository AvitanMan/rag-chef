# Ask Chef cooking answers · 20 December 2026 · Local changes verified

Historical snapshot. For current work, start with the [Ask Chef cooking handoff](chef-llm-handoff.md).

## Paste into the next chat

> I want to test whether Ask Chef keeps two reserved portions straight when ingredients have similar names, serving sizes change, or I move to another step. Read `docs/chef-llm-handoff.md` in the shared JFF checkout and work in `codex/cooking-coach`. Use fresh synthetic recipes, disposable kitchens and the installed local Qwen model. Reproduce any failure before editing, fix the first confirmed cause and retest on unseen questions. Preserve my uncommitted work and leave publication to me.

## Resume in the right checkout

From the shared checkout, run `node docs/map/_tools/check-ask-chef.mjs`. It finds the cooking worktree and checks the mapped application and tests. Follow the [answer workflow](map/processes/ask-chef.md) and [regression guide](map/effects/ask-chef.md). Run the following **in the cooking worktree** before editing.

```sh
git status --short --branch -uall
git rev-parse HEAD
node --input-type=module -e 'import {fingerprintApplication} from "./tools/recipes/evaluation-fingerprints.mjs"; console.log((await fingerprintApplication(process.cwd())).sha256)'
```

- Branch `codex/cooking-coach` at `61b663ad98846252f4a655b4a8ab43c5d1e5146e`. Tested application SHA-256 `c7dbf8f39adae9367076ae29110ba5071b2d326c847f7f4abd6f7d8b705ef8be`.
- The changes are already applied locally. I counted 64 modified tracked files and 10 untracked files, including `app/lib/chef-reserved-portion.ts`, `app/lib/chef-ingredient-order.ts` and `tests/unit/chef-reserved-portion.test.mjs`. Preserve unrelated Plan Chat and shared-checkout work. Recheck drift before relying on these results.

## Next experiment

No failure remains open in the last six independent questions. The next risk is **ambiguous references**. Try two similar foods held in different containers. Ask for a named amount and purpose, then “How much is left?” on the same step and “Do those go in now?” after moving forward. Include a changed yield, a saved override and an unmeasured “some” as controls. Treat these as hypotheses until tested.

- A unique split can support a calculation. When two portions fit, clarify or show both instructions. Never invent a share from an override or a missing amount.
- A previous user question can identify a topic. The selected method and saved dinner supply the quantities. History must stop at a step change. Preserve source IDs, visible step numbers and the distinction between the original direction, calculated portion and saved total.
- Start with `app/lib/chef-step-additions.ts` for amounts and same-step follow-ups, `chef-reserved-portion.ts` for earlier reservations, and `chef-service.ts` for answer selection and verification. Keep generated explanations subject to verification.

## Evidence and limits

The latest **independent** comparison improved from 3/6 to 6/6 on four unfamiliar recipes. Four updated answers came directly from recipe evidence. Two reached Ollama. Model calls fell from 8 to 4. The 13 development questions improved from 1/13 to 13/13. Separately, 81 offline replays yielded 78 identical replies and three correct answers that switched to source quotations. No unintended proposals or kitchen changes were observed.

The live checks used Node 24.24.0, Ollama 0.40.22 and `qwen3.5:9b` with pinned recipes and semantic search off. They exercised the service and rendered answers. Browser interaction, deployed Workers and household use remain unverified on this build. `pnpm typecheck` and all 1,309 source tests passed, including 199 focused checks. The app type check now excludes ignored Playwright output.

Find the matching private report under `output/playwright/chef-portion-followup-*/REPORT.md` in the cooking worktree. Check its fingerprint and read `replies.md`. Treat all those cases as replays. Reuse the local runner in `blind-final/run.mjs` with new `cases.json` files in separate empty output folders. Freeze expectations first, run the same cases on both builds, and reserve a separate unseen set for the final check. Report incomplete, incorrect and withheld replies, citations, model calls, latency and state changes. Keep personal kitchens, catalog snapshots and paid providers out of the experiment.

## Historical model run

The earlier build `c20aa8a7…` missed a corn timing gap and a rose-water addition. [Current coverage](map/effects/ask-chef.md#what-changed-since-the-handoff) explains what was checked later. The original local note is preserved as `previous-handoff.md` beside the latest private report. Its next steps and test counts belong to that earlier build.
