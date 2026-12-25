# RAG Chef architecture refactor handoff

All **13 roadmap steps are complete** in the shared working tree at `$HOME/Documents/JFF` as of 13 December 2026. The final checks passed typecheck, lint, 1,124 source tests, 10 isolated integration tests and 877 browser tests. The work remains uncommitted. No pull, merge, push or deployment was made.

## Working tree and verification rules

1. Run `git status --short --branch` first. This checkpoint is on `main` at `8c14f20`, ahead 1 and behind 9 against the local tracking reference. There were already extensive tracked edits, deletions and untracked files before this pass, including the reorganized tests. Keep them all. A Git diff alone misses new files and entire test directories. Do not pull, reset, clean, stash, overwrite existing work, commit, push, merge or deploy.
2. Recheck the live files, tests and tool versions. Use small edits in place. Keep UI, keyboard and focus behavior, accessibility, persistence formats, command and API contracts, dependencies and pnpm commands stable. Keep tests under `tests/`. Protect the user's database, recipe catalog and saved kitchen. Use the repository's disposable runners for integration and browser work.
3. Give each subagent disjoint files or a read-only review. Coordinate edits to `RagChefApp.tsx` and the shared source tests centrally. Read the current files before extracting code. There are no pending subagent edits.
4. Run `pnpm typecheck`, `pnpm lint`, `pnpm test` and the relevant isolated browser specs after **every** extraction. Finish checking each change before proceeding. Run the full browser matrix at significant milestones, as done after Steps 4, 9 and 13. Record actual counts, failures, skips and retries.

The bundled desktop Node failed to load the native Rolldown binding on this Mac due to a signing mismatch. This session used the already installed Node 24.22.3 and pnpm 11.25. If needed, use the following temporary PATH in the shell running the commands. No system settings or packages need changing.

```sh
export PATH="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin:$PATH"
node --version
pnpm --version
```

## Applied changes

**1. Shared dinner completion.** `app/lib/use-dinner-completion.ts` owns the standalone or planned review, meal ID and quantity fingerprint guards, optional deductions, changed choices, rejection feedback and pending snapshot. Plan and active cooking share the same planned review. A change to selected batches requires a fresh decision even if the original batch returns. The view freezes the submitted preview and blocks cancellation while pending. A rejected command keeps the review editable. The kitchen write queue owns retries and command identity.

Step 8 moved standalone finish and matching session cleanup into the workspace hook. `app/components/RagChefApp.tsx` still coordinates navigation and heading focus. A matching cooked meal must be recoverable before the completion effect runs. Finishing from Plan must preserve another session. `useCookingProgress` still owns persistence, cross-tab changes, recovery and conflicts. Keep the stable completion reset callback when refactoring this area. Preserve recooking and the single dialog inside `CookingWorkspace`.

Updated `tests/browser/e2e/dinner-flow.spec.ts` and `dinner-rejections.spec.ts` for stale quantities and removal, Plan focus with paused progress, pending Escape, save failure, retry identity, cleanup and a single deduction. Characterization tests ran against the original behavior before the hook was wired in.

**2. Shared date and dinner amounts.** `app/lib/date-label.ts` owns local noon date formatting. `app/lib/dinner-amounts.ts` owns source yield validation and portion conversion. `app/components/DinnerAmounts.tsx` owns the editor. Preserve the original fractional batch ratio and apply rounding only to the edited unit. Consumers now import directly, including `tests/integration/source/recipe-presentation.test.mjs`.

**3. Split weekly views.** `app/components/PlanView.tsx` exports `DurablePlanView` and `app/components/ShoppingView.tsx` exports `DurableShoppingView` and `ShoppingReview`. The six-line `WeeklyKitchenViews.tsx` preserves the old exports. The shell and the recipe presentation and shopping purchases source tests now use the owning modules. Step 5 subsequently shared the replacement dialog.

**4. Pantry batch editing.** `app/components/PantryBatchEditor.tsx` owns the modal editor, inline field, draft validation, partial native dates, stale snapshot checks and rejection feedback. `PantryView.tsx` retains filtering, grouping, disclosure focus, snapshots, version keys and undo. Step 9 moved the review queue and review focus restoration into a hook. The shell’s Shopping identification path and `tests/integration/source/recipe-presentation.test.mjs` import the new owner directly.

**5. Dinner selection and replacement.** `app/lib/use-dinner-selection.ts` exports `useDinnerPortions` for discovery drafts and amount edits and `useDinnerSelection` for candidate revalidation, notices, expected meal IDs and placement. It keeps personal amounts, content hashes, exclusions and refreshed estimates. `app/components/ReplaceDinnerDialog.tsx` shares the presentation between the shell and `PlanView.tsx`. Plan keeps its copy template and message. Rejected saves keep the confirmation open. The shell owns drawer and history transitions, focus and navigation after save.

**6. Reviewed dinners.** `app/lib/pending-dinner-save.ts` exports the key, parser and types formerly in `FillEmptyDaysDialog.tsx`. `app/lib/use-reviewed-dinners.ts` stays mounted with the shell, restores the pending request during hydration, reuses the command ID for retries, and handles late receipts and storage failures. Only matching dinners in the current Plan week receive focus. The dialog and recovery banner remain separate. Plan Chat and Fill share the readiness guard.

**7. Shopping purchases.** `app/lib/use-shopping-purchases.ts` owns week counts, dinner scope and invalidation, selected preview items, receipt lookup and confirmation through existing purchase rules. `app/components/PurchaseHistory.tsx` renders weekly receipts and guarded undo. `ShoppingView.tsx` retains keyboard and focus behavior. The shell calls the stable `restoreShopping` callback on history restoration and still owns the batch identification flow. `RagChefApp.tsx` had 1,026 lines at Step 7.

**8. Cooking workspace.** `app/lib/use-cooking-workspace.ts` composes progress and completion. It coordinates entry, method selection by date, ID and status, replacement, visibility, recooking and completion. `useCookingProgress` remains the only persistence owner. A recoverable planned completion clears only the matching active session. The shell retains drawer navigation, Chef interaction and heading focus. `RagChefApp.tsx` now has 966 lines.

**9. Pantry review and draft locations.** `app/lib/use-pantry-review.ts` pins the order of batch IDs and checks eligibility and reasons against the live, unfiltered pantry. It restores focus to the review trigger or heading. The view keeps editor snapshots, version keys, undo and grouping. `locatedPantryDraft` in `app/lib/pantry-input.ts` applies each explicit placement, including Unsorted, ahead of the active location or Chef suggestion. Both `use-pantry-add.ts` and `PantryStorageControls.tsx` use it.

**10. Plan Chat.** `app/lib/plan-chat-thread.ts` parses saved conversations and handles proposal changes, interrupted corrections, command identity and applied context. `app/lib/use-plan-chat.ts` owns requests, interruption, preview refresh, storage, cross-tab updates and Apply guards. `PlanChat.tsx` keeps the mobile dialog, transcript scrolling, keyboard handling and focus.

**11. Recipe instructions.** `app/lib/recipe-instructions.ts` now parses sections for display, storage and method evidence. Step numbers restart per method while evidence IDs and source text keep their original positions and wording. `recipe-presentation.ts` re-exports `instructionSections`. `recipe-store.ts` preserves its empty-section fallback and the raw Wikibooks bypass.

**12. Kitchen synchronization.** `app/lib/use-offline-shell.ts` owns local production service worker registration. `app/lib/kitchen-sync-policy.ts` owns document checks, confirmed base cloning and conflict combination rules. Mutable revision refs, the write queue and retries remain together in `use-kitchen.ts`. The two changes were verified separately.

**13. Quantities.** Migrated twelve unit test files and `tests/integration/source/pantry-input.test.mjs` to `createSourceLoader` before changing runtime imports. The tests still count allocation calls, control React rendering and guard against database access in the relevance ranker. `app/lib/measures.ts` owns generic parsing, units, nine-decimal storage and six-decimal display. `app/lib/ingredient-identity.ts` owns ingredient names, preparation, varieties and package identities. It imports the generic parser. `quantities.ts` re-exports the existing API and keeps stock eligibility, allocation, balance, shopping, completion and undo.

Two issues surfaced during verification. Literal ingredient names `constructor` and `__proto__` previously caused a type error. Only explicit aliases now match, with regression coverage. Both evaluator module lists include the new dependencies. The RAG evaluator also needed the existing Everyday recipe modules to load. A test with a stubbed empty model list confirms that it reaches the model check. No live model quality evaluation was run.

## Verification evidence

Typecheck, lint, 1,113 source tests and 10 isolated integration tests passed on the baseline and after each of Steps 1, 2 and 3. The integration logs report 2 rendered HTML, 4 Chef health and 4 Chef warning tests. Each browser selection has its own `results.json` and `browser.log` under `output/playwright/`. The selections overlap, so their counts should be read separately.

| Run | Browser selection | Passed | Artifact directory |
| --- | --- | ---: | --- |
| Baseline | Dinner flow, rejections, completion layout, cooking, pipeline, resume, discard, app regressions | 156 | `e2e-2026-12-13T13-54-45-666Z-55333` |
| Characterization | Focused completion tests against the original app | 10 | `e2e-2026-12-13T13-58-24-154Z-56323` |
| Step 1 | Baseline selection plus dinner shopping and everyday cooking | 220 | `e2e-2026-12-13T13-59-06-155Z-56496` |
| Step 2 | Yield, portions and amount edits in usability, dinner shopping and personal amounts | 13 | `e2e-2026-12-13T14-00-55-243Z-57414` |
| Step 3 | Shopping checkoff, navigation accessibility, review fill and dinner shopping | 96 | `e2e-2026-12-13T14-07-20-912Z-58487` |

All five browser reports show zero unexpected results, skipped tests and flaky tests. The Step 3 integration artifacts are in `output/playwright/integration-2026-12-13T14-07-27-259Z-58793/`.

### Steps 4–7

After each step, `pnpm typecheck`, `pnpm lint` and `pnpm test` passed with 1,113 source tests and 10 isolated integration tests. The table lists the completed selections. Those runs and the Step 4 matrix had zero failures, skips, flaky results or Playwright retries. Step 7 needed a separate rerun, detailed below. The counts overlap. Steps 5–7 each ran the required focused selection.

For each artifact directory under `output/playwright/`, use `<mode>-2026-12-13T<suffix>`. The integration runs use mode `integration`. Focused runs use `e2e`, with additional modes for Step 12 as noted below.

| Step | Focused browser specs | Passed | E2E suffixes | Integration suffix |
| --- | --- | ---: | --- | --- |
| 4 | Pantry drafts, rejections, upkeep, stocktake, locations, dinner shopping | 162 | `14-13-58-019Z-60234` | `14-13-51-470Z-60181` |
| 5 | Dinner candidates, flow, rejections, personal amounts, usability | 156 | `14-23-20-716Z-65021`, `14-23-22-739Z-65042`, `14-23-24-753Z-65072`, `14-23-26-774Z-65115` | `14-23-14-124Z-64967` |
| 6 | Review fill, Plan Chat, Plan Chat edits, usability | 130 | `14-25-16-142Z-66165`, `14-25-18-162Z-66186`, `14-25-20-173Z-66215`, `14-25-22-207Z-66259` | `14-25-09-533Z-66111` |
| 7 | Shopping checkoff, purchase rejections, purchase review layout, dinner shopping | 79 | `17-06-56-574Z-67872`, `17-06-58-590Z-67892` | `14-27-58-316Z-67171` |

Step 6 assigned all four specs to shards 1 and 3 across desktop and mobile. Shards 2 and 4 were empty.

The first Step 7 attempt used four E2E shards (`14-28-04-905Z-67226`, `14-28-06-929Z-67253`, `14-28-08-935Z-67283`, `14-28-10-957Z-67327`). Shards 1 and 3 both reported suite and teardown timeouts. There were 55 passes, 3 failures and 21 cases that did not run, with zero flaky results or automatic retries. The failures were in `dinner-shopping.spec.ts` at lines 539 and 608 on desktop and 466 on mobile. The full selection passed on two fresh disposable shards without changes to code, test timeouts or retries. The cause of the initial timeouts was not confirmed.

The Step 4 full matrix passed **877 browser tests** including 821 distinct desktop and mobile tests. The development runner also passed its separate occupied-port check.

| Mode | Passed | Artifact suffixes |
| --- | ---: | --- |
| `e2e` | 821 | `14-14-07-318Z-60318`, `14-14-10-294Z-60340`, `14-14-13-353Z-60397`, `14-14-16-335Z-60452`, `14-14-19-390Z-60653` |
| `hosted` | 18 | `14-18-14-125Z-63981` |
| `hosted-dev` | 18 | `14-18-44-549Z-64151` |
| `dev` | 2 | `14-19-28-571Z-64281` |
| `setup` | 2 | `14-19-40-756Z-64346`, `14-19-47-809Z-64388` |
| `smoke` | 16 | `14-19-55-015Z-64445` |

### Steps 8–13

After each change below, `pnpm typecheck`, `pnpm lint` and `pnpm test` passed, including 10 isolated integration tests per run. All source, integration and browser runs in this section had zero failures and skips. No browser case was flaky or retried. The artifact naming convention above applies to every row.

| Step | Change or focused selection | Source passes | Browser passes | Browser suffixes | Integration suffix |
| --- | --- | ---: | ---: | --- | --- |
| 8 | Cooking, pipeline, discard, resume, favorites and timers, dinner flow and rejections | 1,113 | 154 + 16 | `17-10-30-966Z-68790`, `17-10-32-986Z-68813`, `17-10-35-003Z-68835`, `17-10-37-059Z-68863`, `17-10-37-637Z-68888` | `17-10-21-586Z-68734` |
| 9 | Pantry drafts, upkeep, stocktake, locations | 1,114 | 88 | `17-15-04-139Z-70251` | `17-14-54-495Z-70185` |
| 10 | Plan Chat and edits | 1,118 | 44 | `17-24-09-345Z-74513`, `17-24-11-381Z-74533` | `17-23-59-037Z-74460` |
| 11 | Cooking pipeline | 1,121 | 20 | `17-26-05-299Z-75232`, `17-26-07-339Z-75251` | `17-25-54-467Z-75179` |
| 12a | Offline registration | 1,121 | 4 + 18 + 18 + 16 | `17-27-17-221Z-75835`, `17-27-19-278Z-75855`, `17-27-21-344Z-75875`, `17-27-23-379Z-75907` | `17-27-07-205Z-75783` |
| 12b | Synchronization policy | 1,121 | 4 + 18 + 18 + 16 | `17-29-03-504Z-76689`, `17-29-05-548Z-76714`, `17-29-07-576Z-76734`, `17-29-09-680Z-76767` | `17-28-53-120Z-76638` |
| 13a | Test loaders | 1,121 | 98 | `17-33-08-912Z-77712`, `17-33-10-952Z-77732`, `17-33-12-971Z-77752`, `17-33-15-116Z-77780` | `17-32-58-728Z-77656` |
| 13b | Measures | 1,123 | 98 | `17-35-37-125Z-78702`, `17-35-39-160Z-78721`, `17-35-41-173Z-78742`, `17-35-43-302Z-78770` | `17-35-26-409Z-78644` |
| 13c | Ingredient identity | 1,124 | 98 | `17-37-45-297Z-79673` | `17-37-35-003Z-79569` |

Step 8 includes a separate app regression run for cross-tab progress. For Steps 12a and 12b, counts and suffixes follow the order `e2e` (command retries), `hosted`, `hosted-dev`, `smoke`. Each Step 13 selection ran dinner shopping and Pantry semantics. A separate comparison against the pre-extraction module confirmed 55 unchanged runtime exports and 1,288 matching results for parsing, formatting and ingredient cases. The two reserved names were checked separately.

Steps 9 and 13 each passed **877 browser cases** in the full matrix and the separate occupied-port check. The counts below overlap with the focused selections. Each E2E matrix contains 821 distinct cases across all five shards. Comparing files, line numbers, titles and browser projects confirmed that the same 877 cases ran at Steps 4, 9 and 13.

| Step | Mode | Passed | Artifact suffixes |
| --- | --- | ---: | --- |
| 9 | `e2e` | 821 | `17-15-07-153Z-70273`, `17-15-10-174Z-70305`, `17-15-13-189Z-70353`, `17-15-16-274Z-70413`, `17-15-19-349Z-70471` |
| 9 | `hosted` | 18 | `17-19-57-547Z-73505` |
| 9 | `hosted-dev` | 18 | `17-20-33-090Z-73655` |
| 9 | `dev` | 2 | `17-21-29-139Z-73792` |
| 9 | `setup` | 2 | `17-21-45-613Z-73859`, `17-21-55-242Z-73901` |
| 9 | `smoke` | 16 | `17-22-05-276Z-73957` |
| 13c | `e2e` | 821 | `17-37-48-316Z-79698`, `17-37-51-340Z-79729`, `17-37-54-343Z-79779`, `17-37-57-455Z-79831`, `17-38-00-541Z-79887` |
| 13c | `hosted` | 18 | `17-42-55-104Z-83011` |
| 13c | `hosted-dev` | 18 | `17-43-31-251Z-83162` |
| 13c | `dev` | 2 | `17-44-28-988Z-83302` |
| 13c | `setup` | 2 | `17-44-46-060Z-83368`, `17-44-56-058Z-83408` |
| 13c | `smoke` | 16 | `17-45-06-370Z-83464` |

## Repeating the full matrix

Use the existing package scripts for disposable environments. Follow this CI sequence. For the full E2E suite, the milestone runs used all five isolated shards (`pnpm test:e2e --shard=1/5` through `--shard=5/5`) with one worker per disposable database. Review every report and both setup projects.

```sh
pnpm test:e2e
pnpm test:hosted
pnpm test:hosted-dev
pnpm test:dev
pnpm test:setup
pnpm test:smoke
```
