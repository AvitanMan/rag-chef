# RAG Chef workflow map

Choose the workflow that owns the first unexpected result. The two maps
describe different working trees. Confirm the checkout before following code references.

## Ask Chef during cooking

The map lives here. Its `path:line` references are relative to the
`codex/cooking-coach` worktree, since linking to files in the shared
checkout would silently open a different implementation.

| Question | Open one document |
| --- | --- |
| How does Chef get from a question to a source quote, model answer or fallback? | [Ask Chef workflow](processes/ask-chef.md) |
| Why did a follow-up target the wrong step or disappear? | [Cooking question and history](objects/cooking-question.md) |
| What supports the answer and what do the status fields mean? | [Evidence and answer](objects/chef-answer.md) |
| What could a change break and how do I verify it? | [Ask Chef checks and evaluation](effects/ask-chef.md) |

## Ingredient quantities in the shared checkout

For a discrepancy across Pantry, dinner, Shopping and cooking, open the
ingredient workflow first.

| Question | Open one document |
| --- | --- |
| How does an ingredient get matched, reserved, bought, deducted and restored? | [Workflow with two worked examples and tests](processes/ingredient-quantities.md) |
| What might a change break and which checks cover it? | [Impact and focused commands](effects/CONTEXT.md) |
| Which amount belongs to the source, saved dinner or weekly list? | [Dinner requirements and Shopping rows](objects/dinner-requirement.md) |
| What identifies a physical batch, purchase or deduction? | [Pantry batches and receipts](objects/pantry-batch.md) |

**Reserved** means assigned in a preview. **Bought** means checked off in
Shopping. **Added** means the cook confirmed the actual purchase. **Cooked**
records completion even when the cook kept Pantry unchanged.

## Maintaining the map

The [project entry](../../AGENTS.md) and this page are the two entry points
for this [ICM System Map](../../.agents/skills/icm-architect/references/system-map.md).
Keep the small tables here in place of extra indexes and use existing test runners.

1. Start with the changed symbol, its callers and the closest test. Verify
   them in the current worktree. The dated references include uncommitted
   files and cannot be reconstructed from the base commit alone.
2. Update just the affected definition, workflow step or check. Link to the
   source and name the symbol so it can be found if lines move. Refresh the
   review date only after checking the claim. Keep session state in
   [handoffs](../handoffs.md).
3. From the project root, run
   `python3 -I .agents/skills/icm-architect/scripts/links.py docs/map`.
   It checks Markdown paths. For Ask Chef, also run
   `node docs/map/_tools/check-ask-chef.mjs` from the shared checkout.
   [The checker](_tools/check-ask-chef.mjs) locates the cooking branch and
   checks source locations, the app fingerprint and cited tests. Review any
   drift against the code before updating the [workflow](processes/ask-chef.md)
   fingerprints. Verify meaning and behavior separately.

**Check the route.** In a fresh session, start at `AGENTS.md` and allow two
more document reads. Ask why a dinner can need 200 g of rice while Shopping
shows 300 g. The reader should locate both calculations, explain when Pantry
changes and name a check for a lost purchase response. For Ask Chef, ask why
an answer to step 2 can appear while step 1 stays active. The reader should
find both IDs, the check for late replies and a regression command.
