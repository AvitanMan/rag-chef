# RAG Chef improvement handoff

15 December 2026 · **[Local cooking assistant](#local-cooking-assistant) available.** The separate cooking worktree uses the installed Ollama model for step questions in a disposable kitchen.

15 December 2026 · **Priority 4 prepared. The first observed shopping decision is pending.** See [the session plan](#priority-4-observation).

14 December 2026 · **Priority 3 complete locally.** Verified revision `61b663ad98846252f4a655b4a8ab43c5d1e5146e` on `codex/priority-3` descends from the Priority 2 release candidate `289a912a61c380e17018f067c32707aac0b3ddd2`. The seven failures from [#33](https://github.com/AvitanMan/rag-chef/pull/33) reproduced and passed after the fix. All 894 browser cases passed, including a full rerun of one interrupted shard. The [#31](https://github.com/AvitanMan/rag-chef/pull/31) types upgrade remains separate. No push, deployment, remote merge, PR change or new GitHub Actions run.

## Resume here

- Choose a thread in the [handoff index](handoffs.md). The [15 December planning note](next-chat-planning-handoff.md) preserves the earlier Ask Chef comparison.
- For Ask Chef, use the [current cooking handoff](chef-llm-handoff.md), [cooking workflow](map/processes/ask-chef.md) and [current checks](map/effects/ask-chef.md). The [local cooking assistant](#local-cooking-assistant) section below preserves the original setup and results.
- Continue [Priority 4](improvement-roadmap.md#4-observe-one-shopping-decision) with a willing cook. Keep the shopping view unchanged pending evidence. Recheck live PRs and CI before any future integration.
- The Priority 3 branch is at `$HOME/.codex/worktrees/priority-3/JFF`. The detached verification checkout at `$HOME/.codex/worktrees/priority-3-verify/JFF` started with only tracked files and a frozen install. The separate #31 experiment at `$HOME/.codex/worktrees/priority-3-node/JFF` is back at `289a912` with its original dependencies. All three checkouts were clean at the end. This shared handoff records the final evidence so the tested revision stays fixed.
- Before continuing, check `git status --short --branch`, `git status --short -uall` and `git rev-parse HEAD`. Preserve the original `main` at `8c14f20` and every worktree. Avoid pull, reset, clean, stash, overwrite and remote actions. Keep port 3000, personal kitchen data, the local catalog, credentials and real identities out of testing. Use disposable fixtures.

## Local cooking assistant

15 December 2026 · The cooking assistant is on `codex/cooking-coach` in `$HOME/.codex/worktrees/cooking-coach/JFF`. The changes are **uncommitted** on top of `61b663ad98846252f4a655b4a8ab43c5d1e5146e`. Preserve that worktree and use `git diff HEAD` to see the change. The Priority 3 branch and verification checkout are unchanged. This investigation is separate from the Priority 4 shopping decision and the Priority 5 evaluation infrastructure work.

### Trying the local assistant

Use `Cook with Chef.command` in `$HOME/Documents/RAG Chef Household Trial/` with Ollama running locally and the installed `qwen3.5:9b` model. It opens Egg & Pea Fried Rice in a temporary starter kitchen. The launcher needs the cooking worktree’s dependencies, the pinned application patch and Node 22. It binds to loopback, skips port 3000, uses a fresh browser profile and discards the practice kitchen on exit. Close the practice window to finish. The original `Practice kitchen.command` and standard CI setup still use a test model. Their generated replies cannot establish language model quality.

### What changed

- When answering a step question, the prompt asks Chef to lead with the immediate action and to distinguish sequence, checking time and completion. A factual generated answer needs verified support from the right recipe and method step. A warning, recommendation or matching ingredient alone is insufficient. Unsupported drafts retain the existing single local correction and withholding behavior.
- Cooking shows the question and puts available practical advice before the recipe reference. A tip is carried into the immediate matching follow-up as untrusted discussion. It cannot supply evidence and does not cross cooking sessions, changed meals, recipes, steps or revisions. A discarded tip leaves the original step available. Reviewed preparation help recognizes “finely dice” and related modifiers.
- Model tips use the selected skill level and a separate review. The filter blocks verbatim repetition, hand placement, blade handling and touch-based temperature cues. Development checks caught both an inappropriate hand placement suggestion and a subjective heat cue. The protections are limited and do not establish general cooking safety.

### Latest change for cooking follow-ups

The launcher pins the [current local build](../output/playwright/cooking-followups-2026-12-15-bkPdpp/evidence.json). An open session retains its previous version. Leave it intact. New launches use the updated build.

- The client retained the last three question and answer pairs for the same recipe and date. A step change hid the old answer but left its ingredient in the next request. A [synthetic example](../output/playwright/cooking-followups-2026-12-15-bkPdpp/scope.md) asked about milk and moved to a direction that named only 10 g cornstarch. Chef asked which ingredient the cook meant. The updated mobile flow returned the cornstarch amount directly. The older milk question remained visible under Earlier questions.
- Cooking turns now carry their session and resolved direction locally. A cooking request drops the preceding history through the last incompatible cooking turn. Matching follow-ups retain context and the last eligible tip. A different session, meal, recipe, revision, source step or numbered method target cannot pass that earlier cooking turn into the new step. Recipe discussions retain their three visible pairs. Session IDs stay off the wire.
- A separate desktop trial with Egg & Pea Fried Rice asked about onion on step 2, then eggs on step 3. The two totals used saved quantities. Only the egg exchange accompanied “Where should I put them once they're set?” Local Qwen answered “Transfer the set eggs to a clean plate.” The answer passed verification against step 3 and appeared after 19.4 seconds. The kitchen and catalog stayed unchanged. This was one synthetic conversation.
- Application and test typechecks, lint for the four edited files, isolated build and service checks, three selected source tests and the two distinct browser flows passed without retries. Existing unit and mobile coverage was extended. The server and model prompts are unchanged. The full suites below remain historical. No commit, push, merge or deployment.

### Previous change for cooking in progress

The [troubleshooting results](../output/playwright/cooking-troubleshooting-2026-12-15-ZyI1Ex/evidence.json) apply to the preceding build.

- When a cook describes a current problem and asks what to do, Chef can highlight one motion in the selected step for the language model. The prompt asks the model to lead with the motion and its stopping cue, skipping earlier additions. This hint does not replace evidence. The complete instruction, source restrictions, verification and correction rules remain in force. Only some English phrasings and direct motions are recognized. Without a clear match Chef keeps the ordinary prompt.
- The [development example](../output/playwright/cooking-troubleshooting-2026-12-15-ZyI1Ex/scope.md) asked “My rice is clumping. What can I do right now?” in step 5 of Egg & Pea Fried Rice. The earlier checked response restarted with heat and adding rice and soy sauce. The new checked Qwen response was “Keep tossing and stirring to break up the clumps until the rice is hot throughout.” It took 19.9 seconds. The 390 × 844 browser check showed the answer and the entire original step including the later thermometer check. The kitchen and catalog hashes were unchanged. The recorded comparison predates the separate duration and technique changes.
- One new regression covered a matching action with a different food, an order question, an absent symptom, a prohibition, multiple matches and an ingredient addition. It passed along with app typechecking, lint on the three edited files, build and service contracts. The live browser check sent the question once. No previous grounding question matched the new prompt condition. The broader suites below are historical. This one example does not establish wider quality or faster responses. No commit, push, merge or deployment.

### Previous change for step explanations and timing

The [earlier launcher snapshot](../output/playwright/step-coaching-2026-12-15-cfbXs7/evidence.json) records the previous application and evaluator versions.

- The previous run selected the right recipe, method and evidence. In steps 2 and 3 the tip was discarded and the cook saw only the direction. For standalone explanation requests, Chef now supplies the model with a short explanation of a matching action such as fine dicing, beating eggs or stirring them into curds. If the model cannot supply a suitable tip, the built-in explanation can appear as separate general guidance. The original step stays intact. Named questions, prohibitions and saved quantity adjustments retain their existing safeguards.
- For direct duration questions, a checked answer can give the stopping cue yet omit that the step contains no exact time. Chef now makes that gap explicit when the step has an endpoint and no timing clues. This rule is deliberately conservative. It does not resolve every compound timing question.
- The [three development cases](../output/playwright/step-coaching-2026-12-15-cfbXs7/scope.md) used the previous Qwen responses as their baseline. The changed version met all three expectations, up from zero complete answers. The single browser run submitted each question once with fresh context and verified the rendered response. The step 2 dicing tip took 5.8 seconds at desktop width. The step 3 curds tip took 2.4 seconds at mobile width. Both used built-in guidance after model review. The egg duration response took 17.2 seconds at desktop width and combined the app’s timing clarification with the checked model cue. The catalog, kitchen and cited instructions were unchanged. The later troubleshooting change above addresses the clumping reply. These examples cover one dish.
- Application typecheck, lint on the six edited files, isolated build and service contracts passed. All nine selected source checks passed. Existing coverage was extended for timing and one distinct regression covers rejected advice with a built-in alternative. The grounding suite passed 14/14 once on the changed application. The original group passed 8/8, with 4/5 useful answers, 3/3 correct refusals and 1/1 guard checks. The wrong-premise guard withheld one answer as permitted. Focused cooking passed 6/6, with 4/4 useful answers and 2/2 correct refusals. There were no execution failures, unexpected withholding or state changes. The model, evaluation inputs and evaluator matched the earlier run.
- Keep the earlier results below separate. The broader source, browser, integration, journey and fixed-claim suites were not repeated. The work remains local and uncommitted.

### Earlier evidence and limitations

The [local evidence](../output/playwright/cooking-coach-2026-12-15-vaZBJK/evidence.json) identifies the application, model and evaluator versions, exact changes, corpus and diagnostic inputs. The [test inventory](../output/playwright/cooking-coach-2026-12-15-vaZBJK/test-identity-audit.json) counts each final scenario once. Use the local logs and reports for diagnosis. Keep outputs and private trial materials out of Git.

- A development comparison used 11 synthetic cases across five steps. On six specific questions the default test model gave the same irrelevant catalog response six times before the change and zero times afterward. Five were withheld and one used reviewed cutting guidance. In the separate real-model run, five specific answers were model-verified and one was a reviewed dicing technique. The answer about egg timing gave the source cue but left the absence of exact minutes implicit. The clumping reply included earlier actions. With the generic explanation request the first step had a reviewed definition, the last two had tips and the middle two repeated the direction. The five generated answers to specific questions took 18.6–37.8 seconds. Catalog and kitchen hashes matched before and after. These development examples do not measure accuracy across recipes.
- Frozen install, typecheck, lint, build, source and built service checks passed. The full source run passed 1,182 checks. Three overlapping tip cases were then folded into existing tests and only the two edited tests were run again. Both passed, leaving 1,179 distinct source cases. Ten runtime integrations passed. The focused Chef, journey and cooking pipeline browser run covered 71 scenarios. All 141 cases passed across 71 desktop and 70 mobile runs with no retries, skips, failures or flaky results. The full 894-case Priority 3 matrix is historical and was not rerun for this change.
- With local Ollama the grounding suite passed all 14 checks. The original set had 4/5 useful answers, 3/3 correct refusals and one permitted withholding on the wrong-premise guard. Focused cooking had 4/4 useful answers and 2/2 correct refusals. No execution failures or unexpected withholding. All nine journeys and 24 turns passed. The 15 model attempts had a p95 of 15.5 seconds. All 24 kitchen checks and the catalog were unchanged. All 40 fixed claims were unique. The verifier accepted 20/20 supported claims and 0/20 unsupported claims. Evidence recall at six was 100% in both the development and held-out splits.
- The launcher was rehearsed with a real step question before the last verifier adjustment. The final launcher patch checksum matched. The live question was skipped to avoid a duplicate test. No push, merge, deployment or remote PR change.

## Priority 4 observation

**Decision.** Does the cook choose the amount they mean to buy? Misreading a shared weekly total as tonight’s shortage is an untested hypothesis. No shopping baseline, wrong purchase, physical phone trial or screen-reader session has been recorded. Keep the current view and calculations. Do not start Priority 5 as part of this step.

**Next session.** The private facilitator sheet `Shopping decision.md` and launcher `Practice kitchen.command` are in `$HOME/Documents/RAG Chef Household Trial/` beside the unchanged `First dinner.md`. The launcher uses the verified revision, its installed Playwright dependencies and Node 22 on this Mac. It creates a disposable local kitchen and browser profile. Closing the practice window ends the session. Keep all notes outside Git. Use an anonymous session code with permission. Do not request kitchen records, receipts or recordings.

1. Choose **1** in the launcher and let the cook start from the first screen. Ask “Choose tonight’s dinner and show me what you’d buy.” Avoid hints. After their first answer, ask what the shop should cover. Record the chosen path, the first pause or workaround, assistance and any consequence. Keep [recalled meals and the one-week trial](everyday-dinners.md#one-week-household-cooking-trial) separate from direct observation.
2. Only then use **2** for a separate fictional exercise with Tomato Rice and Salmon Bowl. Let the cook explain the quantities and what marking rice bought changes. Establish which meals they meant to cover before judging the answer. A single dinner or a route directly to Whole week cannot establish comprehension of the dinner filter.
3. Tally unassisted correct decisions over all started attempts, prompts and buying mistakes privately for each exercise. Track mistaken pantry additions separately. Keep observed choices, recollections, synthetic exercises and automated checks separate. If scope confusion changes the intended purchase, compare equivalent attempts with a paper row showing both quantities. Require improved unassisted accuracy, no increase in wrong choices and no assumption that Bought adds stock. Keep the current view if it works. An incomplete comparison is inconclusive.

### Priority 4 preparation checks

A temporary archive matched all 496 files of `61b663a`. No product, test, dependency or configuration changes. The local checks used disposable fixtures, a model stub and no personal kitchen. They establish behavior only.

- 54 reservation and purchase tests passed. Both fresh-install projects passed with the deliberate setup failure and recovery. The private launcher starts without that injected fault.
- The desktop [shopping accuracy](../.agents/skills/ragchef-shopping-accuracy/SKILL.md) case passed. The other meal reserves 100 g of pantry rice. Tonight is short 200 g and the week is short 300 g. Checking Bought leaves stock unchanged. Cancel preserves it. Confirming 150 g adds it once despite a lost acknowledgement.
- The separate mobile Chromium arrival test passed at 320 × 568 and 390 × 844 with click, tap and keyboard. At all six arrivals the heading received focus, the list was at the top and the first item fit above navigation. All four browser reports showed zero skips, failures, flaky results or automatic retries.
- Both launcher modes passed headless rehearsals and simulated window closure. Early rehearsal scripts opened Recipes before the cards loaded and waited on a checkbox after its row moved. The corrected rehearsals wait for recipe readiness and verify the moved row under Bought. No participant session was run.
- See [local check records](../output/playwright/priority-4-2026-12-15-b2WP6y/summary.json). These reports contain synthetic data only. Leave them out of Git.

## Priority 3 integration

A live GitHub recheck on 14 December found both PRs still open and blocked, with unchanged heads against `main` at `d0bd522`. Both sets of collector checks passed. The local results below apply to the integrated branch.

### Dependency group and alert assertions

Commit `bdf8151` adopts the ten updates and exact lockfile from [#33](https://github.com/AvitanMan/rag-chef/pull/33) at `2997a6fb1340d872b4d33b943f962b65272c4df9`. The [push job](https://github.com/AvitanMan/rag-chef/actions/runs/49179866872/job/151289922166) and [PR job](https://github.com/AvitanMan/rag-chef/actions/runs/49179873978/job/151289944803) each passed 303 desktop cases and failed the same seven. Later browser steps were skipped.

All 14 traces implicated the [vinext route announcer](https://github.com/cloudflare/vinext/blob/vinext%401.4.8/packages/vinext/src/client/app-router-announcer.ts). In each run the two late backup selections still displayed the two-row preview, but a page-wide query counted the announcer as one error. The other five queries matched both the announcer and an application alert. The same seven failures reproduced on desktop with the updated dependencies before changing the assertions.

The branch replaces 19 page-wide alert queries across seven specs in `tests/browser/e2e/`. It keeps application code, accessibility announcements, CI filters, retry counts and timeouts unchanged.

- `app-alerts.ts` scopes backup checks to the Kitchen backup section. Restore errors can appear outside the preview. The restore test checks the unsupported format message, unchanged state, clearing on valid input, explicit approval and persistence. A temporary negative control supplied an invalid backup and deliberately failed the zero-alert assertion with one real error.
- Chef service failures appear outside the composer. Tests identify the alert by its retry button and check the message and recovery. Refinement errors use the Ask Chef region. The pantry test checks the rice row and `aria-invalid` after correction. Setup and Plan Chat use their named regions.
- The seven cases then passed on both desktop and mobile. Other focused checks covered Chef, Plan Chat, both setup projects and chip editing. Focused results overlap the full matrix.

### Separate Node types investigation

[#31](https://github.com/AvitanMan/rag-chef/pull/31) at `152484ccc01a27a0cf3f4e4a4fb82034a0652bf0` changes `@types/node` from 22.19.19 to 26.6.11. Its [push job](https://github.com/AvitanMan/rag-chef/actions/runs/46324326273/job/141539483885) passed 309 desktop cases and timed out waiting for Edit allergies milk. The [PR job](https://github.com/AvitanMan/rag-chef/actions/runs/46324332477/job/141539504895) passed. The trace expired, so the specific historical cause remains uncertain.

The separate checkout ran three desktop repetitions per condition on the Priority 2 baseline, then with only #31 applied. A normal load created both chips every time. Holding the kitchen GET left the input disabled and directed keystrokes to Settings. Neither chip appeared in any of the six delayed runs. Waiting for the field to become enabled restored focus and created both chips every time. The #31 typecheck passed.

Commit `d791c23` makes the existing `usability.spec.ts` test wait for readiness. It verifies focus and chip creation after comma and Enter before checking edit, pointer removal, Escape and keyboard removal. The revised test passed three times per project with each declaration version. Those were planned repetitions. Retain Node 22 declarations to match `.nvmrc`. The experiment found a timing issue with both versions and gives no evidence that the declarations caused the timeout.

### Clean verification at `61b663a`

Use the [reproduction sequence](#reproduction) below at the Priority 3 revision. Node 22.24.0, pnpm 11.25.0, TypeScript 6.0.3, Playwright 1.66.0 and Python 3.12.14 ran on macOS. The E2E suite ran in five sequential shards with a single worker and disposable databases. GitHub Actions splits by browser project. The local matrix used the installed Chrome and Playwright WebKit. A separate desktop run using Playwright’s managed Chromium passed all seven #33 cases and the #31 chip case in `e2e-2026-12-14T13-07-49-519Z-13499`. To repeat the extra Wrangler check, export `E` as the absolute path of the Priority 3 evidence directory below and run `node "$E/../priority-2-2026-12-14/d1-upgrade.mjs"` from the detached checkout.

| Gate | Result |
| --- | --- |
| Frozen install, source service contracts, app and test typechecks, lint | Passed. Candidate scripts match Priority 2. |
| `pnpm test` | 1,170 source and 10 runtime checks passed, with no skips. The 4 health, 4 warnings and 2 HTML checks are in `integration-2026-12-14T12-09-52-678Z-8417`. |
| Build and built service contracts | Passed for gateway, Catalog, Kitchen and Chef at protocol 1, controls 1 and schema 10. Vite still warned about native config loading and plugin sourcemaps. |
| Collector | 25 passed in a fresh Python virtual environment. |
| Fresh and upgrade fixtures | The real migration journal and revision triggers passed. The schema 9 to 10 SQL fixture preserved the kitchen, command and catalog receipts. The runtime integration and all 11 completed browser runs applied 0010. |
| Local Wrangler D1 | After upgrading 0009 to 0010 the [hashes matched](../output/playwright/priority-3-2026-12-14/verify-d1-upgrade.log). Two dinners, one cooked and one planned, 200 g rice, one purchase and two command receipts survived with zero foreign key errors. |
| Main E2E | 838 passed across five shards, 423 desktop and 415 mobile. |
| Other browser modes | Hosted 18, hosted development 18, development 2, setup 2 and smoke 16 (8 offline Chromium and 8 WebKit). The occupied development port check passed separately. |

**Coverage.** All 894 Priority 2 cases matched by mode, project, filename and title. For 237 cases whose line numbers moved, the diff confirmed the same test declarations. No additions, removals or duplicates. All 11 completed reports had zero unexpected results, skips, flaky cases, automatic retries or suite errors.

**Interrupted run.** Shard 2 first recorded 26 passes, two failures, 137 cases that did not run and two timeout errors during execution and teardown in `e2e-2026-12-14T12-13-44-616Z-9422`. Mac sleep events matched trace gaps of about 595 seconds in `everyday-portions.spec.ts:55`, 544 seconds in `favorites-timers.spec.ts:60` and 860 seconds during the interrupted allergy case in `kitchen.spec.ts`. A manual rerun of the entire shard on the unchanged revision passed the same 165 cases with the original settings. The two failed cases and the interrupted case took 2.6, 5.7 and 1.9 seconds respectively on rerun. Only the complete report counts toward coverage. The interrupted report is retained.

**Preservation.** The branch and detached checkout matched on all 496 tracked files. Gitleaks found no leaks in the three local commits. The shared checkout retained its original Git status. Only this handoff changed among 487 original files. Both Priority 2 checkouts stayed clean.

### Priority 3 evidence

The original checkout holds private local [command logs](../output/playwright/priority-3-2026-12-14/checks.log), [file hashes](../output/playwright/priority-3-2026-12-14/candidate-manifest.json), [matrix comparison](../output/playwright/priority-3-2026-12-14/browser-audit.json), [verification summary](../output/playwright/priority-3-2026-12-14/verification-summary.json), [focused reports](../output/playwright/priority-3-2026-12-14/focused-reports.json) and [chip diagnostic](../output/playwright/priority-3-2026-12-14/chip-diagnostic.spec.ts). Keep these and the raw runner reports out of Git. Focused reports are under `output/playwright/` in the branch and #31 checkouts. The focused report index retains the seven pre-fix failures and one intentional negative control failure.

The following complete reports are under `output/playwright/` in `priority-3-verify/JFF`. Each contains `results.json` and `browser.log`.

| Selection | Report | Passed |
| --- | --- | --- |
| E2E 1/5 | `e2e-2026-12-14T12-10-18-553Z-8701` | 177 |
| E2E 2/5, full rerun | `e2e-2026-12-14T13-03-35-351Z-12825` | 165 |
| E2E 3/5 | `e2e-2026-12-14T12-47-39-293Z-9666` | 167 |
| E2E 4/5 | `e2e-2026-12-14T12-52-40-777Z-10445` | 164 |
| E2E 5/5 | `e2e-2026-12-14T12-56-42-111Z-11267` | 165 |
| Development | `dev-2026-12-14T13-02-09-675Z-12367` | 2 |
| Hosted | `hosted-2026-12-14T13-00-43-157Z-12010` | 18 |
| Hosted development | `hosted-dev-2026-12-14T13-01-19-975Z-12194` | 18 |
| Setup desktop | `setup-2026-12-14T13-02-28-631Z-12521` | 1 |
| Setup mobile | `setup-2026-12-14T13-02-39-274Z-12584` | 1 |
| Smoke | `smoke-2026-12-14T13-02-50-139Z-12669` | 16 |

## Priority 2 integration

The historical Priority 2 candidate is `289a912a61c380e17018f067c32707aac0b3ddd2` on `codex/release-candidate` in `$HOME/.codex/worktrees/release-candidate/JFF`. Its detached checkout at `$HOME/.codex/worktrees/release-verify/JFF` used a fresh install with no local-only inputs or generated outputs copied from the shared checkout. The results below apply to that earlier revision.

At inventory the shared `main` checkout contained 100 modifications, 120 deletions and 242 untracked files. Only this handoff changed among those files. The Git index remained unchanged. The private snapshot, patches, secrets, databases and new run reports are excluded from Git. The candidate includes the local source, reorganized suites, Kitchen Worker, configurations, skills and documentation. The merge history preserves both published and local commits.

- The base was `d0bd522`, including the locked dependencies from #23 and #24, Chef step evidence from #25, reviewed dinner worksheets, attribution and ingredient exclusions from #26, and reviewed Fill with schema 10 from #27. Migration 0010, its snapshot, the journal and the schema all matched the base.
- The candidate includes [#28](https://github.com/AvitanMan/rag-chef/pull/28) at `8ad712c` and [#29](https://github.com/AvitanMan/rag-chef/pull/29) at `3ecc6fb`. Both were open drafts with passing checks when rechecked. Their seven shared paths cover the app, Fill, command validation, quantities, the guide, usability and kitchen persistence. It retains dated placement, existing command replay, fractional Undo, ingredient checks, saved dinner totals and reviewed Chat actions. Commit `bdfd8ee` extends the recurring-shortage fix to both Chat placement and Fill. The two new tests failed before that fix. If a cook buys and uses 200 g of rice, a new dinner that needs another 200 g returns the row to To buy. A newer pending cycle stays checked.
- Local work includes `8c14f20`, the [13 refactor steps](architecture-refactor-handoff.md), ingredient and shopping changes, resumable cooking, the service split, and [Priority 1](#priority-1-results). Dinner selection now passes the shopping date from `use-dinner-selection.ts`. Chef resolves legacy evidence IDs using the same method parser as the displayed steps. Restoring a fraction preserves the local citrus, chickpea and unit handling.
- The integration left [#7](https://github.com/AvitanMan/rag-chef/pull/7) at `337d560` open and separate. Reviewed portions have already landed through #14, #22 and #26. Its alternative auth and local sessions, AI connections and assistant, purchase conflict handling and redesigned views need individual review. Its migrations 0006–0009 conflict with the current history. Do not apply that sequence over schema 10. The #31 and #33 dependency updates and unrelated worktrees stayed outside this candidate. No PR state or remote branch was changed.

### Reproduction

Use a clean checkout of the recorded revision. Run `git rev-parse HEAD` and `git status --short --branch` first. Use Node 22, pnpm 11.25.0, Python 3.12, Chromium and WebKit. Keep the personal kitchen on port 3000 and all saved data out of verification. Run the following in order with disposable fixtures. Do not copy an environment file, Worker state or build output from another checkout.

```sh
pnpm install --frozen-lockfile
pnpm services:check
pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm services:check:build
python3.12 -m venv .venv-recipes
.venv-recipes/bin/python -m pip install -r tools/recipes/requirements.txt
pnpm recipes:test
pnpm exec playwright install chromium webkit
for shard in 1 2 3 4 5; do pnpm test:e2e --shard="$shard/5" || exit 1; done
pnpm test:hosted
pnpm test:hosted-dev
pnpm test:dev
pnpm test:setup
pnpm test:smoke
```

The source suite includes fresh and upgrade checks in the candidate’s `tests/integration/source/reviewed-plan-migration.test.mjs` using the real SQL journal in memory. The runner applies migrations to disposable D1 databases. The logs for all 12 disposable runs showed 0010 applied. The two service checks cover the gateway, Catalog, Kitchen and Chef with protocol 1, controls 1 and schema 10. No hosted configuration, real identity provider, live model or production data is needed for these tests.

### Test mapping

Map old `tests/*.test.mjs` files to [unit](../tests/unit/) or [source integration](../tests/integration/source/) by filename. Browser specs moved under [tests/browser](../tests/browser/) with the Playwright configs. `tests/e2e/chef-health.spec.ts` became [an HTTP test](../tests/integration/runtime/chef-health.test.mjs). The checks for kitchen command persistence, shopping, recipe imports and Chef context now live in source integration. Validation, exclusions and Chat actions use unit tests. The recurring shortage case in the candidate’s `tests/browser/e2e/usability.spec.ts` uses a real second dinner selection on desktop and mobile. The CI project split remains in place. The legacy Shopping test now renders inside React so hooks work.

### Integration checks before the clean checkout

The intermediate merge passed 140 focused tests. The port needed explicit Node types for the test project, a TypeScript 6 compatible Web Crypto stub and the backup parser import in the restored dinner regression. The corrected tree passed 340 focused source cases, 60 Chat browser cases and both recurring purchase browser cases. Typecheck, lint, source contracts, 1,170 source tests and 10 runtime integrations passed. Focused checks overlap the full suites.

### Clean verification at `289a912`

The 495 tracked files had identical SHA-256 hashes in the candidate, scanned archive and second checkout. All 487 original working paths are present, with 453 byte-identical. The eight paths added to the snapshot are the additional dinner guide, six upstream worksheet files and the new migration tests. The original checkout matched the saved snapshot before this handoff update. Gitleaks reported zero findings for the snapshot, final tree and integration commits.

Used Node 22.24.0, pnpm 11.25.0, TypeScript 6.0.3, Playwright 1.65.1 and Python 3.12.14. The checks ran sequentially, using `caffeinate -i` on this Mac. The clean install reused the pnpm cache and kept the lockfile unchanged. The upgrade fixture used only a temporary local D1 database. To repeat the additional Wrangler check from the detached checkout, run `node "$E/d1-upgrade.mjs"` with `E` exported as the absolute path of the local evidence directory below.

| Gate | Clean result |
| --- | --- |
| Frozen install, source service contracts, app and test typechecks, lint | Passed |
| `pnpm test` | 1,170 source passed and 10 disposable runtime checks passed (4 health, 4 warnings, 2 HTML). Zero skips. See `integration-2026-12-14T10-42-52-295Z-98859`. |
| `pnpm build` and built contracts | Passed for all four Workers. Vite warned about a future native config loader and plugin sourcemaps. |
| Collector | 25 passed in a new Python virtual environment. |
| Fresh database | Real migration journal through 0010, singleton revision and insert, update and delete triggers passed. The isolated D1 logs also show 0010 applied. |
| Prior fixture | The 0009 to 0010 SQL upgrade kept the entire kitchen document and both command and catalog receipt rows. Foreign key check passed. |
| Wrangler local D1 upgrade | A fresh isolated database stopped at 0009. After seeding two dinners (one cooked and one planned), one purchase and two command receipts, 0010 left the kitchen and command rows byte-identical, including 200 g remaining rice. The [before and after hashes](../output/playwright/priority-2-2026-12-14/verify-d1-upgrade.log) matched. Zero foreign key errors. |
| Main E2E | 838 passed across five shards, 423 desktop and 415 mobile. |
| Other browser modes | Hosted 18, hosted development 18, development 2, setup 2 and smoke 16 (8 offline Chromium and 8 WebKit). One additional occupied development port check passed outside the browser count. |

**Coverage.** All 877 [Step 13c cases](architecture-refactor-handoff.md#repeating-the-full-matrix) were retained by mode, project, filename and title. The 17 additions below bring the total to **894 distinct cases**. No duplicates or removals. The audit records 20 retained cases whose source line moved. Line numbers are diagnostic because edits moved existing tests.

| Spec | Added case | Project |
| --- | --- | --- |
| `plan-chat.spec.ts` | offline purchase review: I can still accept that rice purchase or turn it down. While I’m deciding, what rice shortage should I plan for? | desktop, mobile |
| `plan-chat.spec.ts` | offline purchase review: Make it 50 g | desktop, mobile |
| `plan-chat.spec.ts` | offline purchase review: Once I accept the rice receipt, how many grams will I still need for the two dinners? | desktop, mobile |
| `plan-chat.spec.ts` | offline purchase review: The rice will arrive the day after both dinners. What amount of rice do I need to buy in time to cook them? | desktop, mobile |
| `plan-chat.spec.ts` | offline purchase review: The shop charged me for the rice but left it out of the bag. How much rice do I still need to pick up? | desktop, mobile |
| `plan-chat.spec.ts` | offline purchase review: What would I still need to buy if I apply this purchase? | desktop, mobile |
| `plan-chat.spec.ts` | offline purchase review: What would I still need to buy if I skip this purchase? | desktop, mobile |
| `plan-chat.spec.ts` | offline purchase review: What would I still need to buy with and without applying this purchase? | desktop, mobile |
| `usability.spec.ts` | a second bought batch of the same shortage can reach pantry after the first dinner is cooked | mobile |

**Failures and retries.** During integration, two new Chat tests first failed (6/8). After the fix the expanded set passed 85/85. The first merge typecheck caught a stale setter and lint found one unused import. A focused Shopping test failed outside React (139/140) and a restored dinner test was missing a backup import (339/340). Both complete selections passed after correction. The first split test typecheck also exposed the Node and Web Crypto types noted above. During clean verification a PyPI download timed out. The install succeeded on the second attempt with a 120-second network timeout. All 11 clean browser reports had zero unexpected results, skips, flaky cases, automatic retries or suite errors. No browser selection needed a rerun. Both focused browser selections passed on their first integrated run.

### Local evidence

[Check log](../output/playwright/priority-2-2026-12-14/checks.log), [131-path test map](../output/playwright/priority-2-2026-12-14/test-map.md), [candidate hashes](../output/playwright/priority-2-2026-12-14/candidate-manifest.json) and [browser comparison](../output/playwright/priority-2-2026-12-14/browser-audit.json) are private local artifacts under `output/playwright/priority-2-2026-12-14/` in the original checkout. Keep this directory out of Git. It includes the original snapshot, tracked patch, untracked archive and `verify-*.log` files. Focused reports in the branch checkout are `e2e-2026-12-14T10-11-30-217Z-97024` and `e2e-2026-12-14T10-12-12-977Z-97283`.

The following directories are under `output/playwright/` in the **detached verification checkout**. Each includes `results.json` and `browser.log`.

| Successful report | Passed |
| --- | --- |
| `dev-2026-12-14T11-51-48-095Z-3798` | 2 |
| `e2e-2026-12-14T11-32-52-316Z-99384` | 177 |
| `e2e-2026-12-14T11-36-20-786Z-238` | 165 |
| `e2e-2026-12-14T11-40-07-808Z-1345` | 167 |
| `e2e-2026-12-14T11-43-16-592Z-2181` | 164 |
| `e2e-2026-12-14T11-46-56-347Z-2806` | 165 |
| `hosted-2026-12-14T11-50-34-822Z-3476` | 18 |
| `hosted-dev-2026-12-14T11-51-05-362Z-3649` | 18 |
| `setup-2026-12-14T11-52-01-929Z-3874` | 1 |
| `setup-2026-12-14T11-52-09-807Z-3927` | 1 |
| `smoke-2026-12-14T11-52-17-799Z-3989` | 16 |

These checks use disposable fixtures and stubbed providers. They establish local reproducibility at the recorded revision. Live model quality, real OAuth, production configuration and deployment remain unverified.

## Priority 1 results

Each [roadmap example](improvement-roadmap.md#1-keep-a-purchase-review-intact) started a fresh Plan Chat with the provider stub unavailable for the week of 19 October 2026. Two dinners required 400 g of rice. The pantry held 300 g. “I bought 75 g of rice” opened a review with Apply enabled. Desktop and mobile used Chromium.

| Follow-up | Before on both projects | Desktop after | Mobile after |
| --- | --- | --- | --- |
| Apply | 25 g | 25 g | 25 g |
| Skip | 100 g | 100 g | 100 g |
| With and without | Both labeled | Both labeled | Both labeled |
| Missing from bag | Unavailable, Apply paused | 100 g | 100 g |
| Delivery after both dinners | Unavailable, Apply paused | 100 g | 100 g |
| Accept receipt | Clarification, Apply enabled | 25 g | 25 g |
| Still deciding | Unavailable, Apply paused | Both labeled | Both labeled |
| Make it 50 g | Revised 50 g preview | Revised 50 g preview | Revised 50 g preview |
| **Correct** | **4/8 per project** | **8/8** | **8/8** |

Both labels show **100 g without applying** and **25 g after Apply**. After the fix all seven questions returned an answer, preserved the visible rows, stored review, digest and command ID, and left Apply enabled. Only the 50 g edit changed the digest and command ID. None of the 16 exchanges per run sent an Apply request or changed the saved document or revision. The corrected exchanges made zero provider calls.

A separate interrupted edit stayed blocked through a missing-bag question until the cook retried the correction. In the lost-acknowledgement test the retry reused the command ID, advanced the revision once and saved one receipt. Both tests passed on both projects.

### What changed in Priority 1

Using `ragchef-plan-chat` and `ragchef-safe-refactor`, the first mismatch was traced to [shopping scope](../app/lib/plan-chat-shopping.ts). The missing-bag wording lacked a scenario cue and reached `plan-intent` in [turn interpretation](../app/lib/plan-chat-turn.ts). Provider failure set `awaitingCorrection`, which correctly paused Apply under the [existing guard](../app/lib/use-plan-chat.ts).

- [plan-chat-shopping.ts](../app/lib/plan-chat-shopping.ts) now checks which ingredient is missing or late, recognizes accepting a receipt, and handles amount and shortfall questions about one pending purchase. Existing preview math, approval, persistence and retry logic are unchanged.
- [plan-chat-turn.test.mjs](../tests/integration/source/plan-chat-turn.test.mjs) checks response kind and final labeled totals without a model. Coverage includes fresh paraphrases, uncertainty, “never arrives”, other ingredients, a coupon and compound dinner resizing.
- [plan-chat-thread.test.mjs](../tests/unit/plan-chat-thread.test.mjs) checks retained correction state and command identity for unchanged and revised proposals.
- [plan-chat.spec.ts](../tests/browser/e2e/plan-chat.spec.ts) runs all eight examples independently, restores the stub in `finally` and checks the interrupted correction. This handoff is the fifth file.

### Priority 1 verification

Run these commands sequentially from the repository root. The two focused commands ran before and after the fix. The remaining checks ran on the candidate.

```sh
node --test tests/unit/plan-chat-*.test.mjs tests/integration/source/plan-chat-turn.test.mjs
pnpm test:e2e plan-chat.spec.ts plan-chat-edits.spec.ts
pnpm typecheck
pnpm lint
pnpm test
pnpm test:e2e
pnpm test:smoke
```

Artifacts are local under `output/playwright/`. Each browser directory contains `results.json` and `browser.log`. The focused counts overlap the full suites.

| Check | Result | Directory or log |
| --- | --- | --- |
| Focused source before | 54 passed, 5 failed including the parent of the four failed subtests | `priority-1-2026-12-14/before-source.log` |
| Expanded source before | 54 passed, 11 failed including the parent, five more phrasings and an unrelated-item test | `priority-1-2026-12-14/expanded-before-source.log` |
| Focused browser before | 52 passed, 8 failed, four misses per project | `e2e-2026-12-14T08-33-11-796Z-88425` |
| Focused source after | 65 passed, including 26 individually reported comparison subtests | `priority-1-2026-12-14/after-source.log` |
| Focused browser after | 60 passed, 30 per project | `e2e-2026-12-14T08-36-37-854Z-88865` |
| Typecheck and lint | Both passed | `priority-1-2026-12-14/{typecheck,lint}.log` |
| Full source and isolated integration | 1,151 source and 10 integration passed | `priority-1-2026-12-14/test.log`, `integration-2026-12-14T08-38-16-149Z-89494` |
| Full E2E, first attempt | 279 passed, 2 failed, 556 did not run, 2 suite errors | `e2e-2026-12-14T08-38-25-404Z-89547` |
| E2E shard 1/5 | 177 passed | `e2e-2026-12-14T09-23-45-523Z-90689` |
| E2E shard 2/5 | 165 passed | `e2e-2026-12-14T09-27-13-003Z-91370` |
| E2E shard 3/5 | 167 passed | `e2e-2026-12-14T09-30-58-095Z-92002` |
| E2E shard 4/5, first attempt | 163 passed, 1 failed | `e2e-2026-12-14T09-34-04-358Z-92663` |
| E2E shard 4/5, complete rerun | 164 passed | `e2e-2026-12-14T09-47-05-131Z-93417` |
| E2E shard 5/5 | 164 passed | `e2e-2026-12-14T09-50-44-389Z-94098` |
| Smoke | 16 passed, 8 Chromium offline and 8 WebKit | `smoke-2026-12-14T09-54-14-032Z-94729` |

The five successful shard reports matched all **837 distinct cases** from the initial selection by file, line, title and project (423 desktop, 414 mobile). No duplicates or omissions. The final checks had zero failures, skips or report errors. All browser runs, including the interrupted attempts, reported zero flaky cases and zero automatic retries.

**Interrupted runs.** The original E2E run hit the 1,200-second suite and teardown limits. System sleep coincided with gaps of about 138 and 446 seconds in the desktop `pantry-semantics.spec.ts` traces (lines 422 and 500), followed by a 1,049-second gap. Both tests passed in shard 2. The first run of shard 4 had a separate lid-close sleep during mobile `pantry-locations.spec.ts:340` (529 seconds). It passed in 2.1 seconds when the whole shard ran again. No Pantry code, timeout or retry settings changed. The reruns used `caffeinate -i pnpm test:e2e --shard=N/5` sequentially to inhibit idle sleep during each command.

**Scope and limits.** No known Priority 1 regression remains in these checks. The unavailable stub verifies deterministic routing for the selected wording. It does not measure live model quality or household frequency. The rules cover a single pending purchase. Keep the [release matrix](architecture-refactor-handoff.md#repeating-the-full-matrix) for a release milestone. Hosted, development and setup suites were outside this checkpoint.
