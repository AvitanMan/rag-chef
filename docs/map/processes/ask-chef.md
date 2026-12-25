---
type: process
status: verified
reviewed: 2026-12-23
base: codex/cooking-coach@61b663a
application: 7178781cf4878486d94abfecbbfe2999f13fcd730acdf60bdbeb4b4082a505a5
tests: 91ef59289b633af1c3f689efc14bd73b1c1cf697b317af30fdfe7ec02703cc59
consumes: [../objects/cooking-question.md]
produces: [../objects/chef-answer.md]
---

# Ask Chef from cooking question to displayed answer

**Start in the shared checkout.** Run `node docs/map/_tools/check-ask-chef.mjs`
to locate **`codex/cooking-coach`** and compare the working files with this
map. All code and test locations below are relative to that worktree.
The implementation includes uncommitted files. The [21 December handoff](../../chef-llm-handoff.md)
records the baseline before the changes to cooking reports.

If Chef suggests editing a recipe after the cook describes what went wrong,
start at [intent and routing](#why-a-report-can-miss-coaching). For a bad
tip, start at [draft and review](#how-a-local-tip-is-checked).

## From question to recipe

1. **Capture the question.** `app/components/CookingWorkspace.tsx:239`
   records the question and active step. `buildCookingContext` in
   `app/lib/chef-request.ts:54` carries recipe and meal hashes. A cook on
   Oven step 1 (`stepEvidenceId: S5`) can ask about step 2
   (`methodStep.number: 2`, `methodStep.evidenceId: S6`). Keep both.
   `sameCookingStep` at `app/lib/chef-request.ts:71` controls which
   [earlier turns](../objects/cooking-question.md) can be reused. Chef can
   answer about S6 while S5 is visible. That turn cannot supply same-step
   history for the next question.
2. **Check the kitchen.** `app/lib/use-chef-request.ts:78` waits for a saved
   kitchen. The route at `app/api/chef/route.ts:7` forwards to the Chef
   Worker at `worker/chef.ts:58`. In `answerChef`, a stale revision or
   changed meal can fail before search (`app/lib/chef-service.ts:221`).
   Check for a 409 before debugging a prompt.
3. **Find the recipe.** `app/lib/chef-service.ts:248` resolves prior choices
   and calls Catalog. `searchRecipeCatalog` in `app/lib/catalog-search.ts:167`
   applies source and recipe constraints before ranking. An explicit recipe ID
   narrows eligible results to that recipe. An open query can combine lexical
   and semantic search. Compare exclusions and the ranked IDs. At
   `app/lib/chef-service.ts:287`, a changed recipe or missing active step
   can invalidate the request.

## Why a report can miss coaching

**Check intent first.** `app/lib/chef-service.ts:297` calls `recipeQueryIntent`
with the cook's previous reports. In `app/lib/recipe-query.ts:194`, trace
a missing quality through `missingSensoryCue` at `app/lib/recipe-query.ts:168`,
the exclusion parser at `app/lib/recipe-query.ts:218` and the final mode at
`app/lib/recipe-query.ts:244`. The same word can mean an absent property
or an instruction to omit food. Check for a separate ingredient, dietary
or equipment restriction in the next clause.

For “avoid losing half my pepper” or “without the rim tearing,” inspect the complete phrase in
`avoidsUnwantedResult` at `app/lib/recipe-query.ts:135`. For “no film to
pull up,” check `nothingToRemove` at `app/lib/recipe-query.ts:179`.
These checks apply to a focused recipe. A separate “no butter” still
requests an adaptation.

**Follow the first branch that diverges.** An adaptation can set
`allowChanges` unless the question is about a restriction or equipment
(`app/lib/chef-service.ts:361`). When it does, `factualQuestion` is false
(`app/lib/chef-service.ts:381`). That rules out `mayCoach` at
`app/lib/chef-service.ts:445` before any tip classifier runs. A full answer
can then contain an unsaved proposal. Changing the decision prompt alone
cannot affect this branch.

**Check both ways into coaching.** For an eligible local Ollama step,
`app/lib/chef-service.ts:448` checks `needsKitchenContext`
(`app/lib/chef-service.ts:110`) and `asksForCookingAdvice`
(`app/lib/chef-cooking-tip.ts:187`). A quoted step in history can mention
stock without the cook asking about it. If this route misses, the classifier
at `app/lib/chef-service.ts:450` has its own eligibility checks.

- Both routes check earlier user turns. `withoutColdStart` at
  `app/lib/chef-cooking-tip.ts:110` treats “it's straight out of the fridge”
  as a starting condition in the observation. Check the original question
  for a separate inventory request. The model gets the original words.
- `stepQuestion` replaces numbered references with “this step” at
  `app/lib/chef-service.ts:398`. `reportContext` in
  `app/lib/chef-cooking-tip.ts:118` discounts incidental timing and
  possession phrases for routing. `canClassifyCookingReport` at
  `app/lib/chef-cooking-tip.ts:148` checks the step, question and prior
  cook turns. A negative sensory goal can qualify under `describesGoal`
  at `app/lib/chef-cooking-tip.ts:74`. Action prohibitions, doneness and
  source questions have separate guards.
- `classifyCookingReport` at `app/lib/chef-cooking-tip.ts:170` receives
  the complete step question and earlier user reports. Only a valid
  `coaching` response switches paths. A failure leaves the source path
  available. The classifier neither drafts nor approves a tip.

## From recipe to evidence

4. **Resolve the requested step.** `focusedCookingStep` in
   `app/lib/chef-context.ts:16` uses the method-specific target. An unresolved
   method step prompts clarification at `app/lib/chef-service.ts:362`.
   For a single selected recipe, check `preparationHelp` in
   `app/lib/chef-preparation.ts:22` before investigating generation.
   Step additions, dinner calculations and direct step facts follow in
   `app/lib/chef-service.ts:382`. A saved dinner total alone cannot establish
   how much goes in now. For a two-part addition, see `dinnerStepAmount`
   at `app/lib/chef-step-additions.ts:190`. It can calculate from matching
   source measurements or a measured start and an explicit remainder.
   Check the original directions alongside the saved total when the split
   cannot be calculated.
   For “How much goes in the mug and what is it for?”, follow
   `portionPurpose` in `app/lib/chef-step-additions.ts:317`.
   `portionTransfers` in `app/lib/chef-portion-transfer.ts:19` pairs each
   transfer with its adjacent remainder. `transferTopic` at
   `app/lib/chef-portion-transfer.ts:90` can resolve a short reply to a
   choice between two containers. The previous
   question can identify the food. `measuredTransfer` in
   `app/lib/chef-step-additions.ts:378` checks the selected ingredient,
   other uses, original yield and saved total before scaling both shares.
   A dinner override cannot establish the split.
5. **Inspect the selected lines.** Direct answers select their support IDs
   at `app/lib/chef-service.ts:481`. Otherwise `selectRecipeEvidence` in
   `app/lib/chef-evidence.ts:15` can keep a whole short recipe or prioritize
   focused steps, neighbors, notes and ingredients within a budget. A pinned
   recipe can still use step embeddings. For focused factual questions across
   multiple methods, inspect the method filter at `app/lib/chef-service.ts:491`.
   Compare [selected IDs and cited facts](../objects/chef-answer.md).

## From evidence to a reply

6. **Choose the answer path.** `app/lib/chef-service.ts:542` can return
   a direct recipe answer with `generation: catalog_fallback`. For example,
   `waitingHelp` at `app/lib/chef-ingredient-order.ts:465` can quote the
   toasting cue and state that the step gives no exact duration. A later
   rest cannot supply that duration. At `app/lib/chef-service.ts:553` a
   focused answer or practical question can get a source direction and
   [separate tip](#how-a-local-tip-is-checked). Otherwise follow the full
   generation path below.
7. **Check generated claims.** Hosted mode blocks model generation here.
   OpenAI factual and adaptation requests preflight the local verifier
   (`app/lib/chef-service.ts:590`). For an eligible draft, follow
   `models.generate` and structured validation at `app/lib/chef-service.ts:630`,
   `verifyChefAnswer` at `app/lib/chef-verification.ts:117`, then the
   focused source, completeness and grounding checks at `app/lib/chef-service.ts:713`.
   At `app/lib/chef-service.ts:724`, Chef checks the current step and
   earlier reservations cited by the verifier. An unlabelled original
   amount can be wrong for a scaled dinner even when the source supports it.
8. **Separate correction from user retry.** At `app/lib/chef-service.ts:773`,
   one correction is possible after the first Ollama factual step draft
   fails with `unsupported_claim`. It requires a draft and a live request.
   This rule does not retry OpenAI or verifier outages. Failed cooking
   answers can return `unverified` with the exact direction and a notice
   instead of the rejected text (`app/lib/chef-service.ts:816`).
9. **Display the answer in context.** `app/lib/chef-service.ts:853`
   rechecks context before returning. `app/components/CookingWorkspace.tsx:242`
   matches the question, active step and returned `stepEvidenceId` (S5).
   The answer can cite S6 while S5 is visible. Advancing hides the late
   reply. Retry in the UI starts a new request. A proposed kitchen
   edit follows the separate [Plan Chat review](../../../.agents/skills/ragchef-plan-chat/SKILL.md).

## How a local tip is checked

1. **Preserve the step and limits.** `app/lib/chef-service.ts:560` passes
   the focused step and profile. For practical advice, the previous
   direction in the same method can identify a matching reserve
   (`heldBackForStep` at `app/lib/chef-service.ts:100`). A reserve alone
   cannot authorize another addition. `app/lib/chef-cooking-tip.ts:539`
   collects ongoing limits. Distinguish a restriction on available tools
   (`app/lib/recipe-query.ts:19`), a missing spare (`app/lib/recipe-query.ts:28`),
   an avoided utensil (`app/lib/recipe-query.ts:50`), a forbidden motion
   (`app/lib/recipe-query.ts:61`) and a fixed object (`app/lib/recipe-query.ts:278`).
2. **Identify the question.** `splitCookingReport` at
   `app/lib/chef-cooking-result.ts:14` accepts an observation before or
   after a question or an indirect multi-sentence report. A qualifying
   detail after a question can still reach classification via
   `cookingObservation` at `app/lib/chef-cooking-result.ts:27`.
   `reportedResult` at `app/lib/chef-cooking-result.ts:31` recognizes
   comparisons and serving conditions, including a pairing named in the step.
   `currentResult` at `app/lib/chef-cooking-result.ts:54` can remove a
   proposed stricter target from the draft. A passive wait keeps its
   written goal. Inspect `passiveProgress` at `app/lib/chef-cooking-result.ts:7`.
3. **Find the selected prompt.** Start at `app/lib/chef-cooking-tip.ts:550`
   for staged methods and fixed-heat follow-ups. Check tool limits and
   prevention at `app/lib/chef-cooking-tip.ts:570`, progress at
   `app/lib/chef-cooking-tip.ts:585`, decision eligibility at
   `app/lib/chef-cooking-tip.ts:599` and gradual mixing at
   `app/lib/chef-cooking-tip.ts:640`. For a decision about a written pairing
   or fixed heat, inspect `endpoint` at `app/lib/chef-cooking-tip.ts:633`.
   A report of nothing left to remove can prompt a stop check for a
   removal step. “Lift and fold until evenly colored” keeps its written
   endpoint even when no lumps remain (`app/lib/chef-cooking-result.ts:48`).
   Only the generator receives the hint from `coachingPrinciple`
   (`app/lib/chef-cooking-tip.ts:351`). Missing tools and passive progress can use shorter requests.
4. **Inspect the attempt.** `suggest_cooking_tip` at
   `app/lib/chef-cooking-tip.ts:720` includes a separate `result` on
   decision drafts. A failed action in the cook's own words can trigger
   `setbackPrompt` on the first attempt (`app/lib/chef-cooking-result.ts:82`
   and `app/lib/chef-cooking-result.ts:95`). When inferring damage from
   a broken part, check what the written step asks the cook to preserve.
   A clean release can mean success.
   An explicit reference to an attempted tip or a decision
   retry can trigger `recoveryPrompt` (`app/lib/chef-cooking-tip.ts:698`
   and `app/lib/chef-cooking-result.ts:126`). Check the
   [history rules](../objects/cooking-question.md#which-earlier-turns-are-available)
   before assuming the cook tried a previous suggestion.
5. **Find where a tip disappeared.** Formatting, profile and step checks
   start at `app/lib/chef-cooking-tip.ts:729`. Inspect `changesStep`
   (`app/lib/chef-cooking-tip.ts:283`), `movesFixedObject`
   (`app/lib/chef-cooking-tip.ts:447`) and `repeatsAdvice`
   (`app/lib/chef-cooking-tip.ts:466`) before looking for a review call.
6. **Compare the actual action with the goal.** Review selection starts at
   `app/lib/chef-cooking-tip.ts:647`. A decision gets a separate
   `review_cooking_tip` call, which can use the same Ollama model.
   `app/lib/chef-cooking-tip.ts:782` applies the
   [decision checks](../objects/chef-answer.md#which-decision-did-the-reviewer-check).
   Free-form local coaching has at most two attempts sharing a 20-second
   tip deadline (`app/lib/chef-cooking-tip.ts:532` and `app/lib/chef-cooking-tip.ts:620`).
   Each decision attempt gets one draft and at most one review. Count
   classification and full answers separately.
7. **Distinguish texture adjustments.** `decisionCoach` at
   `app/lib/chef-cooking-judgment.ts:18` separates consistency and flavor.
   An eligible texture adjustment calls `assess_texture` on the step and
   question without the draft (`app/lib/chef-cooking-tip.ts:763`).
   `textureVerdict` at `app/lib/chef-cooking-judgment.ts:51` compares that
   need with the reviewed effect. A replacement can use a different review
   prompt (`app/lib/chef-cooking-judgment.ts:29`) and retain the original need.

## Check this route

**Hits** · Changing intent can change which evidence, draft, review and
unsaved proposals reach the cook.

**Does not hit** · Displaying a tip or proposal leaves the saved meal and
Pantry unchanged. Check the separate apply path for an unexpected write.

In the cooking checkout, run the method and correction cases with injected
dependencies. Check that the cited step matches the question and that a
repeatedly rejected draft stays hidden.

```sh
node --test --test-name-pattern='a numbered method question|generated cooking help only sees|focused cooking help' tests/integration/source/chef-context.test.mjs tests/integration/source/application-services.test.mjs
```

See [regression checks and evaluation](../effects/ask-chef.md) for timing,
follow-ups, tips, late replies and the limits of these tests.
