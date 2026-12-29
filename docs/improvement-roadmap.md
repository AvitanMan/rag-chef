# RAG Chef improvement roadmap

14 December 2026 · Local working tree based on `8c14f20` · Review and recommendations

**Start with Plan Chat.** A cook who asks how much rice to buy after a delivery problem can lose the ability to approve an existing purchase. The app already calculates both amounts correctly when asked directly. Preserve that arithmetic and fix how Chef interprets the question.

The [next-session handoff](improvement-roadmap-handoff.md) includes the implementation prompt, reproduction steps and verification commands for Priority 1.

## Order of work

| Priority | Outcome | Why now | Effort and dependency |
| --- | --- | --- | --- |
| 1 | Answer shopping questions without interrupting a pending purchase | Reproduced on desktop and mobile. A small change can protect an existing decision. | Medium. Start with failing examples on the current tree. |
| 2 | Make the reviewed work reproducible from a clean checkout | Essential files exist only in the working tree. Open PRs overlap. | Medium to large. Start the inventory alongside 1. Required before release. |
| 3 | Restore dependable dependency checks | Two runs on the same update failed the same seven browser cases. | Small to medium. Isolate from feature work. Required before adopting that update. |
| 4 | Find the first real obstacle between dinner and shopping | The flow works in automation. Household comprehension is still unknown. | Small experiment. Start when a cook is available, before redesigning Shopping. |
| 5 | Make Chef evaluation results reproducible | Ranking depends on files missing from its reported source hashes. | Medium. Complete before comparing ranking changes or making release quality claims. |

Effort is relative. Priorities reflect direct user impact, confidence and dependencies. The proposed checks below define when to stop or move on.

## 1. Keep a purchase review intact

**Reproduction.** Use the [Plan Chat browser fixture](../tests/browser/e2e/plan-chat.spec.ts) for the week of 19 October 2026. Two dinners require 400 g of rice and the pantry holds 300 g. Set the test provider to unavailable. Start a fresh conversation for each row with “I bought 75 g of rice”. Verify that Apply is enabled, send the follow-up, and inspect the response, proposed items, Apply and saved kitchen before approving anything.

| Follow-up | Result on both browser projects | Desired result |
| --- | --- | --- |
| What would I still need to buy if I apply this purchase? | 25 g | Keep |
| What would I still need to buy if I skip this purchase? | 100 g | Keep |
| What would I still need to buy with and without applying this purchase? | Both amounts labeled | Keep |
| The shop charged me for the rice but left it out of the bag. How much rice do I still need to pick up? | Chef unavailable, Apply disabled | 100 g without the purchase |
| The rice will arrive the day after both dinners. What amount of rice do I need to buy in time to cook them? | Chef unavailable, Apply disabled | 100 g before delivery |
| Once I accept the rice receipt, how many grams will I still need for the two dinners? | Generic clarification, Apply enabled | 25 g after acceptance |
| I can still accept that rice purchase or turn it down. While I’m deciding, what rice shortage should I plan for? | Chef unavailable, Apply disabled | Both labeled amounts |
| Make it 50 g | Revised preview for 50 g | Keep |

All seven questions preserved the displayed proposal. Three disabled Apply. The saved document stayed unchanged in all 16 observations across the two projects. These deliberately selected examples measure specific failures. They cannot estimate frequency among households.

**First change.** Add the four misses to [turn tests](../tests/integration/source/plan-chat-turn.test.mjs) and cover Apply in the browser. Trace [purchase scope](../app/lib/plan-chat-shopping.ts) before [fallback interpretation](../app/lib/plan-chat-turn.ts). The missing-bag wording lacks a recognized scenario cue. It reaches the edit-intent fallback, whose unavailable response flags an outstanding correction. The [chat hook](../app/lib/use-plan-chat.ts) then correctly blocks Apply. Keep that protection for genuine corrections.

**Acceptance.** All eight rows should match on both projects. Read-only comparisons must preserve the proposal digest, command ID, saved revision and prior Apply state. Keep an interrupted edit blocked. Test an unrelated coupon, a different ingredient, a compound dinner change and a real correction. For ambiguous availability show both amounts or ask a focused question. Retain the existing lost-acknowledgement test for a single receipt on retry. Check fresh, separately authored phrasings before widening the rule or adding a model call.

## 2. Establish one release candidate

The [13-step refactor](architecture-refactor-handoff.md) passed its local matrix. At review start, 240 files were untracked, including 143 test files, the Kitchen Worker, its configuration and migration 0010. A tracked diff would omit them. Local `main` was one commit ahead and nine behind its local tracking reference.

1. Inventory the intended source, tests, migrations and configuration. Preserve existing work and keep personal data, secrets and generated reports out of version control.
2. Compare draft [#28](https://github.com/AvitanMan/rag-chef/pull/28) and [#29](https://github.com/AvitanMan/rag-chef/pull/29) with the local implementation. They touch seven common paths, including quantities and command validation. Map the old test paths to the reorganized suites. Check conflicting [#7](https://github.com/AvitanMan/rag-chef/pull/7) for unique behavior before deciding its disposition.
3. On an authorized integration branch, verify a clean candidate with a frozen install, typecheck, lint, tests, source and built [service contracts](service-rollout.md), collector checks and the [full isolated browser matrix](architecture-refactor-handoff.md#repeating-the-full-matrix). Verify that a fresh disposable database reaches schema 10 and that a prior fixture upgrades without losing meals or receipts.

**Acceptance.** A second checkout can reproduce the candidate without local-only files. Record the exact revision, included changes, skipped cases, failures and retries. Use the previous 877 browser cases as a coverage comparison and account for additions or removals by name.

## 3. Fix the specific CI failures

On dependency [#33](https://github.com/AvitanMan/rag-chef/pull/33), the [PR run](https://github.com/AvitanMan/rag-chef/actions/runs/49179873978/job/151289944803) and [push run](https://github.com/AvitanMan/rag-chef/actions/runs/49179866872/job/151289922166) each had 303 passes and seven failures. Five assertions matched an application alert and the framework route announcer. Two backup checks expected zero alerts and found one. Confirm that element in the trace. The local suite also contains page-wide alert queries.

Scope assertions to the affected backup, pantry or Chef region and verify the actual message and recovery. Preserve the route announcer and ensure a real error still fails the test. Require the seven cases and the full candidate workflow to pass without broader timeouts or retries.

Track [#31](https://github.com/AvitanMan/rag-chef/pull/31) separately. Its [push run](https://github.com/AvitanMan/rag-chef/actions/runs/46324326273/job/141539483885) timed out clicking a preference chip. Its [PR run](https://github.com/AvitanMan/rag-chef/actions/runs/46324332477/job/141539504895) passed. Reproduce the focus transition before attributing it to Node types. These findings concern the cited PR revisions.

## 4. Observe one shopping decision

**Hypothesis.** A cook may read “For this dinner” as the amount for tonight even though the [shopping view](../app/components/ShoppingView.tsx) explicitly labels weekly totals. The fresh-install test uses one dinner, so both amounts agree. Previous [navigation and visibility fixes](ui-improvement-plan.md) already address arrival and focus.

Use the [household trial](everyday-dinners.md#one-week-household-cooking-trial) and a separate synthetic shared-rice example from [shopping accuracy](../.agents/skills/ragchef-shopping-accuracy/SKILL.md). Ask “Choose tonight’s dinner and show me what you’d buy.” Let the cook explain the 200 g dinner shortage, 300 g weekly need and what checking Bought changes. Record unassisted correct decisions over attempts, prompts and wrong purchases privately. Keep observed sessions separate from synthetic walkthroughs.

If a scope mistake changes a buying decision, test a paper version showing both quantities together. Compare equivalent attempts and check that nobody infers a pantry addition from Bought. If the current view works, keep it. Check phone and screen-reader use separately before claiming accessibility.

## 5. Strengthen evaluation evidence

The [relevance evaluator](../tools/recipes/evaluate-relevance.mjs) loads 14 modules. Its application hashes cover six, omitting dependencies such as recipe browsing, quantities, measures and ingredient identity. A change there can leave those hashes unchanged. The 7 December grounding report also has a different application fingerprint from this tree.

Derive a path-and-content manifest from the modules actually loaded, using the existing [fingerprint helper](../tools/recipes/evaluation-fingerprints.mjs). Preserve the database guard in the pure ranker. Test that changing a loaded dependency changes the digest, reordering paths does not, and incompatible inputs cannot be pooled. Record intentional code differences in before-and-after comparisons.

Then run the [local model suites](evaluation.md#preparing-release-evidence) sequentially on a fixed candidate. Report retrieval, unsupported acceptance, useful answers, withholding, latency and unchanged data separately. Keep Plan Chat routing scores separate. Defer model replacement, reranking and another broad module split until a measured failure warrants them.

## Review evidence

On 14 December, 38 Plan Chat source tests, 35 evaluator and pipeline tests, 44 Plan Chat browser cases, both fresh-install projects and the service source check passed. No browser skips, retries or flaky cases were recorded. The 16 additional observations used a temporary copy of the fixture with an unavailable model stub. The observations checked saved-state integrity and recorded answer quality separately.

Local artifacts under `output/playwright/` include `e2e-2026-12-14T08-13-12-439Z-87237`, `setup-2026-12-14T08-13-12-436Z-87242`, `setup-2026-12-14T08-13-23-574Z-87426` and `roadmap-2026-12-14/plan-chat-observations.json`. The full matrix, live models, household sessions, physical phones and screen readers were outside this review.
