---
name: ragchef-change-impact
description: Assess what a proposed change, working diff or PR could break outside the edited code in RAG Chef. Trace hidden consumers, recover the reason for a behavior and verify the assumption that matters most.
---

# Trace the effect of a change

Identify the base, candidate and intended behavior. For local work start with `git status --short --branch`, `git diff HEAD --stat` and `git ls-files --others --exclude-standard`. Read the relevant new files too. For a branch use its actual merge base and full head SHA. Keep unrelated local work separate. For a proposal without code, mark predicted effects as hypotheses. A review can finish without modifying the checkout.

## Find the hidden dependency

Describe one observable difference for a cook, then trace the old and new values through their producers and consumers. Go past direct imports. Look for serialized names, saved snapshots, date or household scope, time of validation, caches, UI recovery and other processes reading the same data. Use the [service map](../../../docs/service-boundaries.md) to locate ownership.

When intent changes the verdict, use `git log --follow -- path`, `git log -S 'symbol' -- path`, the introducing diff, related tests and available PR discussion. Follow a rename through the old path. Cite the decision or say why it remains unknown. Separate a rationale inferred from today's implementation from one recorded by its author.

| If the edit touches | Follow the effect through | Try to disprove |
| --- | --- | --- |
| Ingredient identity or quantity | [Measures](../../../app/lib/measures.ts) → [planning](../../../app/lib/kitchen-planning.ts) → [purchases](../../../app/lib/shopping-purchases.ts) and saved meals | A unit conversion preserves usable stock, dinner-specific shortage and weekly totals even with another dinner reserving the same batch. |
| Review or retry | [Chat hook](../../../app/lib/use-plan-chat.ts) → [Kitchen Apply](../../../app/lib/plan-chat-kitchen.ts) → [receipt storage](../../../app/lib/kitchen-command-store.ts) | A lost acknowledgement can be retried once the revision advances, while an edited proposal cannot reuse the same command ID. |
| Worker or storage shape | [Service contracts](../../../service-contracts.json), binding clients, request parsers, migrations and old snapshots | Old data remains readable and a stale or cross-household write leaves both kitchens unchanged. |
| Recipe ranking or cooking evidence | [Shortlist](../../../app/lib/catalog-search.ts), [evidence](../../../app/lib/chef-evidence.ts), displayed directions and evaluation loaders | A reordered step still cites the original source, and the evaluation exercises the same code as the app. |

## Test the key assumption

Choose the most consequential credible failure. State the precondition, action and result that would falsify the assumption. Pair a normal path with a nearby rejection, stale state or interruption. Use real code with disposable fixtures. Check for mocked boundaries that bypass the behavior under review.

For example, moving revision validation ahead of receipt lookup might reject an already committed purchase after a lost response. Inspect [the storage cases](../../../tests/integration/source/kitchen-command-persistence.test.mjs) and run the relevant check from the root.

```sh
node --test --test-name-pattern='Plan chat previews and revises' tests/integration/source/kitchen-command-persistence.test.mjs
```

For reload behavior also use `pnpm test:e2e plan-chat.spec.ts -g 'lost purchase acknowledgement'`. Confirm the intended test and projects ran. Check the repeated command ID, revision delta, purchase count and final stock. Keep the personal kitchen, catalog and port 3000 out of experiments. Use the [refactor workflow](../ragchef-safe-refactor/SKILL.md) for an approved extraction.

Lead with the highest-impact reproduced issue, its file and line, triggering sequence, smallest fix and regression test. Separate confirmed, ruled-out and untested risks. Give commands, actual observations, and the cheapest next check for uncertainty. A green storage test alone leaves browser recovery unverified.
