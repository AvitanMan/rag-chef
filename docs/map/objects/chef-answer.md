---
type: object
cluster: ask-chef
universe: live
status: verified
reviewed: 2026-12-23
base: codex/cooking-coach@61b663a
entity: app/lib/chef-service.ts
---

# What supports an Ask Chef answer?

Use the **`codex/cooking-coach`** worktree for all locations below.
`ChefStructuredAnswer` (`app/lib/chef-schema.ts:114`) carries the text,
claims and proposals. `ChefApiResponse` (`app/lib/chef-schema.ts:143`)
adds the context, evidence, verification and optional tip. Compare one
synthetic `/api/chef` response with its [question and step](cooking-question.md)
and inspect the first mismatch.

| Question | What to compare | Code to inspect |
| --- | --- | --- |
| Was the right recipe available? | `outcome`, exclusions and `retrieval.ranked`. Separate a blocked recipe from an empty search. | `app/lib/catalog-search.ts:167` |
| Did Chef see the necessary lines? | Compare the recipe's original ingredient (`I`), instruction (`S`) and note (`N`) IDs with `selectedEvidenceByRecipeId`. Check `evidenceRetrieval` for method and completeness. A direct answer can deliberately select only a few lines. | `recipeEvidence` in `app/lib/chef-context.ts:134` and `app/lib/chef-service.ts:481` |
| What did Chef actually cite? | Match each `sourceFacts` entry's recipe ID, evidence ID and text against the original. A cited recipe title alone cannot establish a step time. | `validateStructuredAnswer` in `app/lib/chef-service.ts:1058` |
| Does an amount apply now? | Compare `planningFacts` and the saved dinner total with the wording of the requested source step. A calculated share needs an unambiguous split. A personal amount or override supplies only a total. | `dinnerStepAmount` in `app/lib/chef-step-additions.ts:190` and `app/lib/chef-service.ts:426` |
| Which answer reached the screen? | Compare `answerStatus`, `answerKind`, `answer`, `cookingInstruction` and `cookingTip`. The UI can show an instruction in place of the response prose. | `app/lib/chef-service.ts:859` and `ChefAnswerContent` in `app/components/CookingTechniqueReferences.tsx:7` |

## Read the status fields together

- `generation: catalog_fallback` can describe a useful direct quote or a
  withheld draft. `answerStatus` distinguishes an answer, clarification,
  lack of source support and a response that could not be verified.
- For generated claims, compare `verification.status` and `reason`.
  `rejected` and `unavailable` have different causes. Check
  `app/lib/chef-verification.ts:117`. Even a checked claim can miss the
  requested action. `app/lib/chef-service.ts:717` requires focused support
  for generated factual step help and checks missing cues.
- A direct reference can have `verification.status` of `not_required` and
  still include a tip. `generateCookingTip` at `app/lib/chef-cooking-tip.ts:518`
  can supply a built-in motion or request a separately reviewed suggestion.
  The service keeps the quoted direction if a requested practical tip
  fails. Check `app/lib/chef-service.ts:567` for `unverified` and
  `app/components/CookingWorkspace.tsx:249` for the retry button.
- `ChefAnswerContent` shows the tip first with a heading and last without
  one. Check `app/components/CookingTechniqueReferences.tsx:7` when
  comparing service recordings with the cooking view.
- Inspect `chefChanges` alongside the answer. The cooking view shows
  proposals separately at `app/components/CookingWorkspace.tsx:251`.
  A checked sentence can accompany a poor suggestion. Score the complete
  visible reply, including these proposals.

## Which decision did the reviewer check?

`resultDraft` in `app/lib/chef-cooking-result.ts:115` retains the private
`verdict` and the tip. The draft chooses `stop`, `continue`, `separate`,
`repair` or `test`. Recovery also asks what to protect and which obstacle
remains. A reported setback can use those fields on the first attempt.
These labels stay out of the answer and the review request.

For a decision, compare the proposed sentence with the step, complete
step question, relevant observations and limits in `app/lib/chef-cooking-tip.ts:769`.
The reviewer returns `suitable`, `goalMet` and `furtherAdjustment`
(`app/lib/chef-cooking-result.ts:171`). `resultAssessment` at
`app/lib/chef-cooking-result.ts:188` compares those flags with the verdict
and checks for explicit processing commands in a purported stop. An
approving reviewer can still be overruled. A malformed review ends the
attempts. A corrected verdict after a mismatch requires a fresh review
even for identical wording.

## If you change this

**Hits** · A decision schema change affects generation, local validation,
the independent review and whether the cook sees advice or a retry.
Follow the [tip path](../processes/ask-chef.md#how-a-local-tip-is-checked).

**Does not hit** · The full recipe verifier, texture adjustment assessment
and passive wait checks have their own contracts. A successful decision
review establishes neither a recipe fact nor a saved change.

## Check a change

For a true claim attached to the wrong step, start at
`tests/integration/source/rag-pipeline.test.mjs:136`. For a failed tip
review, use `tests/unit/chef-cooking-tip.test.mjs:78`. A withheld draft may
still leave the cook with a source quote. Track usefulness separately from
[successful withholding](../effects/ask-chef.md#choosing-an-evaluation).
