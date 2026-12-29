---
type: object
cluster: ask-chef
universe: live
status: verified
reviewed: 2026-12-23
base: codex/cooking-coach@61b663a
entity: app/lib/chef-request.ts
---

# Cooking question and history

All code and test locations below are relative to the **`codex/cooking-coach`**
worktree. Locate it with `git worktree list`. The [workflow](../processes/ask-chef.md)
identifies the version reviewed.

## Which step is the cook asking about?

`ChefRequest` carries the question and history (`app/lib/chef-schema.ts:57`).
Its `ChefDinnerContext` (`app/lib/chef-schema.ts:69`) keeps the visible step
separate from the requested one. The cook can read step 1 and ask about
step 2 without advancing the recipe.
In the Oven example in `tests/integration/source/chef-context.test.mjs:102`,
the selected method begins at the fifth source instruction.

| Value | Example | Meaning |
| --- | --- | --- |
| `stepEvidenceId` | `S5` | Source ID of the step on screen. The UI uses it to decide whether to show the reply. |
| `methodStep.number` | `2` | The requested number in this method. Visible numbering restarts within each method. |
| `methodStep.evidenceId` | `S6` | The source direction to answer from. The source positions include headings. |

`buildCookingContext` in `app/lib/chef-request.ts:54` captures the session
recipe and optional planned meal. `cookingSourceStep` and `cookingMethodStep`
in `app/lib/chef-context.ts:186` and `app/lib/chef-context.ts:198` resolve
the two IDs. When the requested method step cannot be resolved, inspect
`app/lib/chef-service.ts:362` for clarification. Substituting `S2` could
answer from another method.

## Which earlier turns are available?

- `sameCookingStep` in `app/lib/chef-request.ts:71` compares the dates,
  revision, meal and recipe identity and hashes. The requested numbers
  must match and **both method targets must equal the visible step ID**.
  Repeating a question about S6 while viewing S5 does not make it a
  same-step exchange. `buildChefRequest` at `app/lib/chef-request.ts:137`
  drops history through the last incompatible cooking turn and keeps
  up to six messages. A new cooking session also breaks the chain.
- A cook may still mean the reserved portion after moving to the next
  step. With no compatible history, `earlierTransfers` in
  `app/lib/chef-reserved-portion.ts:127` checks multiple reservations.
  For a question like “Do those go in now?”, it can quote the current
  direction and both uses or ask which food the cook means.
  For a single split, `separatedPortions` in
  `app/lib/chef-reserved-portion.ts:168` checks the selected method for the
  earlier split, the active direction and the later use. It can quote the
  distinction or ask which portion the cook means without restoring stale
  messages.
- `chefTurnForResult` at `app/lib/chef-request.ts:89` attaches an approved
  tip to its own turn. `discussionAnswer` at `app/lib/chef-request.ts:96`
  can append that tip as optional advice to the matching cooking answer.
  It supplies neither [recipe evidence](chef-answer.md) nor planning tips.
  `app/lib/use-chef-request.ts:118` keeps up to three exchanges.
- An `unverified` reply adds no turn. For a different question immediately
  following it in the same session and step, Ollama may receive the cook's
  last message without the withheld answer. See `app/lib/chef-request.ts:146`
  for length and identity checks and `carryCookingReport` at
  `app/lib/chef-request.ts:169` for selection. A short follow-up can depend
  on that observation. A detailed update can replace it while earlier
  restrictions still matter. A full history gives up its oldest pair to
  make room. A retry of the same question never appends the withheld message.
- **What did the cook actually try?** On a decision, `attemptedTip` requires
  an explicit reference back and a tip in the immediately preceding
  assistant message. `earlierReports` can resolve a short reference.
  Inspect `app/lib/chef-cooking-tip.ts:653` and compare the input to the
  [decision review](chef-answer.md#which-decision-did-the-reviewer-check).
  A cook can also describe their own failed action. For a detailed
  setback, the draft and review can see the immediately preceding
  observation separately from the latest result
  (`app/lib/chef-cooking-tip.ts:663`). On a removal check,
  `cookLimits` can keep an access restriction without carrying forward
  the old description of the food (`app/lib/chef-cooking-tip.ts:669`).
  Ordinary technique advice has a separate `previousTip` check at
  `app/lib/chef-cooking-tip.ts:692`.

## If you change this

**Hits** · Prompt history, tool and movement limits, and which answer
can be shown. `app/components/CookingWorkspace.tsx:242` checks the active
step, original question and returned `resolvedContext.stepEvidenceId`.
A late reply stays off the next step.

**Does not hit** · Changing history leaves the selected method, source
quantities, timer and saved dinner alone. To recover an earlier split after
advancing, use the source helpers above.

## Check a change

Use `tests/unit/chef-request.test.mjs:153` for turn isolation,
`tests/unit/chef-request.test.mjs:232` for withheld reports and
`tests/browser/e2e/cooking-pipeline.spec.ts:254` for late replies.
Use the [focused commands](../effects/ask-chef.md#source-checks) in the cooking checkout.
