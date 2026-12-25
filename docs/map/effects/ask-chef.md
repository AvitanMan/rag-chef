# What could an Ask Chef change break?

Run `node docs/map/_tools/check-ask-chef.mjs` in the shared checkout.
Use the **`codex/cooking-coach`** worktree it identifies for every source
location and test command below. Follow the [answer workflow](../processes/ask-chef.md)
to the first incorrect value. For a failed fix, conflicting clues or an
unnecessary adjustment, go to [practical questions and follow-ups](#practical-questions-and-follow-ups).

## Source checks

Choose the command matching the behavior. These tests use synthetic inputs
and injected or stubbed services. They cannot establish live model quality.

**Question and conversation.** When a follow-up uses an earlier ingredient,
trace `sameCookingStep` at `app/lib/chef-request.ts:71` and
`focusedCookingStep` at `app/lib/chef-context.ts:16`. Check session
isolation, a question targeting another step, a stale kitchen and method
selection in `tests/unit/chef-request.test.mjs:153`,
`tests/integration/source/chef-context.test.mjs:102`,
`tests/integration/source/chef-context.test.mjs:639` and
`tests/integration/source/chef-context.test.mjs:1324`.

```sh
node --test tests/unit/chef-request.test.mjs tests/integration/source/chef-context.test.mjs
```

**Reserved portions and serving sizes.** Follow `separatedPortions` in
`app/lib/chef-reserved-portion.ts:168` after a step change. The service
check at `tests/integration/source/chef-context.test.mjs:1368` distinguishes
the raw pear topping from the diced fruit with an empty history. For a
scaled dinner, `tests/integration/source/chef-context.test.mjs:1347` checks
the calculated addition, saved total and unchanged source quotations. The checks at
`tests/integration/source/application-services.test.mjs:1508` and
`tests/integration/source/application-services.test.mjs:1563` use a
permissive verifier to exercise the guard at
`app/lib/chef-service.ts:724` for current and earlier amounts.
`tests/integration/source/application-services.test.mjs:1546`
keeps the first side’s turning cue separate from final doneness.

**Similar names and multiple portions.** Start at
`tests/unit/chef-step-additions.test.mjs:338` for separate juices.
Check an override at `tests/unit/chef-step-additions.test.mjs:373`, a choice
of bowls at `tests/unit/chef-step-additions.test.mjs:404` and a change of
topic at `tests/unit/chef-step-additions.test.mjs:430`.
`tests/integration/source/chef-context.test.mjs:1423` checks two currant
portions in a different method. It follows a calculated amount through
a same-step remainder question and then checks the directions shown
with empty history on the next step.

**A portion’s amount and purpose.** The service test at
`tests/integration/source/chef-context.test.mjs:1383` checks that the
peas and cider answers quote the correct method step without generating
a causal explanation. The cases at `tests/unit/chef-step-additions.test.mjs:246`
and `tests/unit/chef-step-additions.test.mjs:269` cover mismatched containers,
timers, changed servings and missing details. Keep the generated-claim checks in
`tests/unit/chef-causal.test.mjs` when changing this path. For a scaled
portion and its remainder in the same direction, start at
`tests/unit/chef-step-additions.test.mjs:279`. The service test at
`tests/integration/source/chef-context.test.mjs:1404` checks the
follow-up about which beans stay whole and the unchanged source citation.

```sh
node --test tests/unit/chef-reserved-portion.test.mjs tests/unit/chef-step-additions.test.mjs tests/unit/chef-causal.test.mjs tests/integration/source/chef-context.test.mjs tests/integration/source/application-services.test.mjs
```

**Recipe and evidence.** Inspect `app/lib/catalog-search.ts:167` for a
wrong recipe and `app/lib/chef-evidence.ts:15` for a missing direction.
Guard against a pantry match rescuing a weak candidate and a warning
standing in for a cited step. See `tests/unit/recipe-shortlist.test.mjs:33`
and `tests/integration/source/rag-pipeline.test.mjs:136`.

```sh
node --test tests/unit/recipe-query.test.mjs tests/unit/recipe-shortlist.test.mjs tests/integration/source/rag-pipeline.test.mjs
```

**Direct answer, correction and withholding.** Check the source helper
before the prompt. For a rejected generated answer, compare the focused
step and stopping cues at `app/lib/chef-service.ts:717` with the single
Ollama correction condition at `app/lib/chef-service.ts:773`.
`tests/integration/source/application-services.test.mjs:209` exercises
correction and withholding. `tests/integration/source/application-services.test.mjs:242`
checks a reversed cue.

```sh
node --test tests/integration/source/application-services.test.mjs tests/unit/chef-question-plan.test.mjs tests/unit/chef-step-additions.test.mjs
```

### Practical questions and follow-ups

**Which answer did Chef try to give?** [Trace intent](../processes/ask-chef.md#why-a-report-can-miss-coaching)
before changing the prompt. Check `allowChanges`, `factualQuestion` and
`mayCoach` at `app/lib/chef-service.ts:361`, `app/lib/chef-service.ts:381`
and `app/lib/chef-service.ts:445`. A full recipe answer uses a different
verifier. A change to tip review cannot fix an incorrect adaptation.

| What went wrong for the cook? | First checks in the cooking checkout |
| --- | --- |
| A missing quality triggered a recipe change, or Chef ignored a real exclusion | Compare prevention and omission at `tests/unit/recipe-query.test.mjs:431`, missing clues and restrictions at `tests/unit/recipe-query.test.mjs:508`, and a second taste at `tests/unit/recipe-query.test.mjs:554`. Follow the result through the service at `tests/integration/source/application-services.test.mjs:1988`. |
| A question about movement or avoiding a tool was treated as a shortage | Check motion versus exclusion at `tests/unit/recipe-query.test.mjs:345`, a missing spare at `tests/unit/recipe-query.test.mjs:416` and motion counts at `tests/unit/chef-question-plan.test.mjs:177`. Check actual stock and appliance requests at `tests/integration/source/application-services.test.mjs:1673` and `tests/integration/source/application-services.test.mjs:1743`. |
| A first comparison or an indirect report missed coaching | Check `tests/integration/source/application-services.test.mjs:1944` for a later inventory question and `tests/integration/source/application-services.test.mjs:1779` for invalid or unavailable classification. See `tests/unit/chef-cooking-tip.test.mjs:1566` for negative goals and `tests/unit/chef-cooking-tip.test.mjs:1590` for timing. |
| The next answer forgot what happened or repeated a failed fix | Compare an approved tip at `tests/unit/chef-request.test.mjs:185` with a withheld reply at `tests/unit/chef-request.test.mjs:232`. Check a near-copy at `tests/unit/chef-cooking-tip.test.mjs:344`, explicit attempts at `tests/unit/chef-cooking-tip.test.mjs:1446` and persistent limits at `tests/unit/chef-cooking-tip.test.mjs:1540`. |
| Chef misread progress or kept adjusting after success | Check a partial sample at `tests/unit/chef-cooking-tip.test.mjs:1055`, the written pairing at `tests/unit/chef-cooking-tip.test.mjs:1207`, a passive wait at `tests/unit/chef-cooking-tip.test.mjs:1418` and a resolved symptom at `tests/integration/source/application-services.test.mjs:1914`. |
| The proposed action contradicts a stop or a retry escapes review | Inspect independent review at `tests/unit/chef-cooking-tip.test.mjs:1307`, malformed responses at `tests/unit/chef-cooking-tip.test.mjs:1427`, a corrected verdict at `tests/unit/chef-cooking-tip.test.mjs:1549` and further processing at `tests/unit/chef-cooking-tip.test.mjs:1613`. Check attempt limits at `tests/unit/chef-cooking-tip.test.mjs:137`. |
| A retry changed the method or used a reserved ingredient | Start at `tests/integration/source/application-services.test.mjs:1878` for a preceding reserve. See `tests/unit/chef-cooking-tip.test.mjs:1516` for a blocked addition, `tests/unit/chef-cooking-tip.test.mjs:1634` for fixed heat, `tests/unit/chef-cooking-tip.test.mjs:1656` for cookware and `tests/unit/chef-cooking-tip.test.mjs:1673` for gradual mixing. |
| A texture change went the wrong way | Check `assess_texture` separately at `tests/unit/chef-cooking-tip.test.mjs:1525` and a retry at `tests/unit/chef-cooking-tip.test.mjs:1070`. Compare the written target with the effect on the affected portion. |

For a follow-up blocked by an earlier observation, start with
`tests/integration/source/application-services.test.mjs:2071`. Check
the complete “without” phrase at `tests/unit/recipe-query.test.mjs:569`,
a cold start beside a stock question at `tests/unit/chef-cooking-tip.test.mjs:1686`
and a clean release beside a damaged edge at `tests/unit/chef-cooking-tip.test.mjs:1704`.

For accidental loss or a failed technique, check the coupled behavior in
`tests/integration/source/application-services.test.mjs:2017`. The cook
first needs a different motion, then asks whether to stop. Check that
each tip is reviewed, an old symptom stays resolved and a real omission
or pantry question still goes through the appropriate checks.

```sh
node --test --test-name-pattern='reports of failed attempts|determiners on an object|a reported failed action|missing residue cannot|protecting food and finding|a failed motion after|a subject and an unwanted|a cold starting condition|a release only' tests/unit/recipe-query.test.mjs tests/unit/chef-cooking-tip.test.mjs tests/integration/source/application-services.test.mjs
```

The seven cases below cover the second sample and second taste, explicit
failed suggestions, independent and malformed reviews, contradictory stop
advice and gradual mixing. Run the full recipe-query suite above for the
other exclusions.

```sh
node --test --test-name-pattern='a second sample or contrast|a missing quality after a second taste|an explicit reference to a failed suggestion|a decision review checks the action|a malformed decision review|a stop label and positive review|gradual mixing keeps' tests/unit/recipe-query.test.mjs tests/unit/chef-cooking-tip.test.mjs tests/integration/source/application-services.test.mjs
```

**Read a live trace.** Count a decision turn once if any `suggest_cooking_tip`
request has a separate `result` field. Count each call, including retries.
Check the request body for `classify_cooking_report` and `assess_texture` if a
runner groups them under generation. Follow the [draft and review](../processes/ask-chef.md#how-a-local-tip-is-checked)
to distinguish a draft filtered before review from a reviewer rejection.
Compare `suitable`, `goalMet` and `furtherAdjustment` on each attempt.
A reviewer can approve the wrong sensory target or change its assessment
of the same observation. Grade the displayed advice, withheld replies
and unsaved proposals against the latest report. Check source IDs and
unchanged state separately.

### Advice and model boundaries

The HTTP test at `tests/integration/source/recipe-import.test.mjs:1550`
uses stubbed responses to check three draft formats and keep private
labels out of the reply. Inspect `app/lib/chef-cooking-tip.ts:518`
when an optional tip disappears or contradicts the step. Verify that a
failed tip review leaves the source answer usable and hosted access stays
blocked. See `tests/unit/chef-cooking-tip.test.mjs:78` and
`tests/integration/source/chef-model-boundary.test.mjs:20`.

```sh
node --test tests/integration/source/chef-model-boundary.test.mjs tests/unit/chef-cooking-tip.test.mjs tests/unit/chef-grounding.test.mjs
```

## Browser checks

If the response is correct but the cook sees another step's answer,
inspect `app/components/CookingWorkspace.tsx:242`. The cases at
`tests/browser/e2e/cooking-pipeline.spec.ts:254` and
`tests/browser/e2e/cooking-pipeline.spec.ts:440` cover
method selection, late replies and tip follow-ups. The first asks about
Oven step 2 while step 1 is active, then advances during a delayed request.
The user retry case at
`tests/browser/e2e/chef-journey.spec.ts:590` preserves the timer, meal and
progress. Use the disposable runner and expect three cases on each of
desktop and mobile with the model stub.

```sh
pnpm test:e2e cooking-pipeline.spec.ts chef-journey.spec.ts -g 'cooking answers follow the selected method|step coaching leads|retrying a rejected cooking answer'
```

## Choosing an evaluation

For a live comparison use the cooking checkout's `docs/evaluation.md`.
Use disposable fixtures and run only the relevant evaluations sequentially.

| Question | Evaluation | Look for |
| --- | --- | --- |
| Was the right recipe retained? | `pnpm recipes:relevance-eval` | Ranking, exclusions and abstention under lexical and semantic retrieval |
| Can the verifier distinguish supported claims from invented ones? | `pnpm recipes:rag-eval` | Retrieved evidence and acceptance on fixed claims |
| Did Chef give useful answers and withhold unsupported claims? | `pnpm recipes:grounding-eval` | Useful answers, correct refusals and guard behavior separately |
| Did a follow-up help without changing state? | `pnpm recipes:journey-eval` | Per-turn usefulness, model calls, latency and unchanged kitchen and catalog |

Keep [evaluation comparisons](../../../.agents/skills/ragchef-eval-comparison/SKILL.md)
on matched inputs. Record the app, evaluator and model fingerprints. Report
first attempts separately from replays. Count an omitted requested detail
even if every displayed claim passed verification.

## What changed since the handoff

The [historical corn and rose-water run](../../chef-llm-handoff.md#historical-model-run) was
on app fingerprint `c20aa8a7…`. The later snapshot `6b2f567c…` has the
same base commit but different `app/lib/chef-ingredient-order.ts` and
`app/lib/recipe-query.ts`. The service test file also changed. Neither snapshot
represents the current cooking worktree.

| Reported miss | Where to look | Current synthetic coverage |
| --- | --- | --- |
| Toasting corn lost the lack of a precise time | `waitFoods` at `app/lib/chef-ingredient-order.ts:395` and `waitingHelp` at `app/lib/chef-ingredient-order.ts:465` | `tests/integration/source/application-services.test.mjs:1012` calls the Chef service without a model. The reply quotes S3, preserves occasional shaking and brown spots and states there is no exact time. The two minutes belong to standing. The case at `tests/integration/source/application-services.test.mjs:1033` checks ambiguous names. |
| Rose water and “just before serving” were parsed together | `additionTiming` at `app/lib/chef-ingredient-order.ts:139` and `additionObjects` at `app/lib/chef-ingredient-order.ts:143`, then `measuredObject` at `app/lib/chef-ingredient-order.ts:189` | `tests/integration/source/application-services.test.mjs:1051` calls **preparationHelp**. It preserves the two teaspoons, covered 30-minute chill with a gentle halfway turn, then one teaspoon just before serving. Its alternate method uses S5–S7 for visible steps 2–4. This test stops before service response and display. |

On 20 December 2026 a separate one-off service replay of the nectarine
fixture on `6b2f567c…` returned the exact S5–S7 directions with no model
calls or proposed changes. The permanent test still covers the helper.
Neither check establishes how a live model or the UI handles fresh wording.

To revisit the permanent cases, run the following from the cooking checkout.

```sh
node --test --test-name-pattern='a wait can use a different short name|short food references must be unique|timing phrases stay' tests/integration/source/application-services.test.mjs
```
