---
name: ragchef-plan-chat
description: Diagnose or change RAG Chef Plan Chat when a follow-up picks the wrong dinner, misreads a purchase, changes a proposal, pauses Apply or resubmits a write. Covers the weekly chat and its review lifecycle.
---

# Trace a Plan Chat turn

Reproduce the shortest synthetic exchange that preserves the issue. Record the displayed week, saved revision, active recipe or meal, pending actions, outstanding correction and expected effect of the next message. Keep real household conversations, browser storage and kitchen data out of the test.

## Establish the expected behavior

Use the [rice conversation](../../../tests/integration/source/plan-chat-turn.test.mjs) to separate arithmetic from intent. Two dinners need 200 g each, the pantry has 300 g and a 75 g purchase is awaiting approval.

| Follow-up | Expected behavior |
| --- | --- |
| What do I need this week? | The saved shortage is 100 g. |
| What if I apply the purchase? What if I skip it? | Applying would leave 25 g. Skipping would leave 100 g. Show both when the comparison leaves the choice open. |
| Make the purchase 50 g. | Review the revised amount. Saved stock stays at 300 g until Apply succeeds. |

Pair a new phrasing with a similar question or edit that should take a different path. For a read-only answer, check that the prior proposal survives and the question itself does not pause Apply. An earlier unresolved correction must still block Apply.

## Find the first difference

1. Inspect the request to `/api/kitchen/plan-chat/turn` and the response. Check the focused meal, date, ordinal and prior suggestion in [turn interpretation](../../../app/lib/plan-chat-turn.ts). Compare the chosen branch with [shopping scope](../../../app/lib/plan-chat-shopping.ts) and [quantity follow-ups](../../../app/lib/plan-chat-quantity.ts). Keep calculations deterministic. When the same amount is wrong outside chat, trace [shopping accuracy](../ragchef-shopping-accuracy/SKILL.md).
2. Compare the proposed actions and [preview](../../../app/lib/plan-chat-actions.ts) with the [kitchen review](../../../app/lib/plan-chat-kitchen.ts). Check household, revision, target identity, date and digest before investigating model wording. A replaced dinner or stale preview must never silently redirect a write.
3. For a correct response but wrong UI, inspect [thread transitions](../../../app/lib/plan-chat-thread.ts) and [request and storage handling](../../../app/lib/use-plan-chat.ts). Check interruption, refresh and another tab. An unchanged review keeps its command ID. A changed digest needs a new one. Simulate a lost acknowledgement only on a disposable kitchen and verify retry records the purchase once.

## Verify the change

From the repository root, select the relevant tests. For a change spanning the turn and Apply, run both commands.

```sh
node --test tests/unit/plan-chat-*.test.mjs tests/integration/source/plan-chat-turn.test.mjs
pnpm test:e2e plan-chat.spec.ts plan-chat-edits.spec.ts
```

Report the first mismatch, response kind, proposal and Apply state, and saved state before and after. Distinguish deterministic or stubbed checks from live model results. A recipe grounding score cannot establish Plan Chat routing accuracy.
