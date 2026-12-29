---
name: ragchef-shopping-accuracy
description: Trace a missing, extra or wrong grocery amount from a saved dinner through pantry reservations, the weekly list and purchase review. Use when dinner and Shopping appear to disagree, an unknown amount looks covered, or checking Bought seems to change stock.
---

# Trace one ingredient from dinner to the grocery list

Start with the cook’s question: **“How much is missing for dinner?”**, **“How much should I buy for the week?”** and **“How much did I actually buy?”** can have three different answers. Identify which one the cook needed before changing arithmetic or copy. This path works without Chef or embeddings.

## Use a case you can check on paper

Use the repo’s synthetic [Tomato Rice and Salmon Bowl](../../../tools/testing/fixtures.mjs): two uncooked dinners in the same week, each needing **200 g rice**, with **100 g rice** on hand. Write expected values before looking at the UI:

| Where the cook looks | Expected result |
| --- | --- |
| Tomato Rice dinner panel | **200 g** missing for this dinner: the other saved dinner reserves the 100 g first. |
| Shopping → For this dinner | **300 g** shared rice shortage: 200 + 200 − 100. This view filters weekly rows by ingredient, not by amount; it does not show the salmon row. |
| Shopping → Whole week | The same **300 g** rice row, with the same Bought state. Checking it does not add 300 g to the pantry. |
| Add bought items to pantry | Enter **150 g** as the actual purchase. Cancel must leave stock alone; confirmation adds only 150 g once, even if the request is retried. |

## Find the first disagreement

If the discrepancy appears only in a Plan Chat follow-up about an unapplied purchase, check [the proposal and question scope](../ragchef-plan-chat/SKILL.md) first. For a mismatch shared by Shopping and dinner, check [unit conversion](../../../app/lib/measures.ts) and [ingredient identity](../../../app/lib/ingredient-identity.ts) before tracing allocation.

1. Record date, portions, original measure, effective dinner amount and each eligible stock batch. Check personal scaling and final dinner overrides before inspecting the list. A recipe name match is not a quantity: cooked rice is not uncooked rice, and “one bag” does not establish grams. Preserve **review needed** instead of guessing a conversion.
2. Compare the dinner after other same-week reservations with `shoppingForWeek` in [shopping-purchases.ts](../../../app/lib/shopping-purchases.ts) and `buildShoppingList` in [quantities.ts](../../../app/lib/quantities.ts). If the numbers agree on paper but the shopper interprets them differently, check the scope label, units and exported text. Don’t change allocation to repair a label.
3. For a state change, distinguish checkbox → purchase preview → confirmed purchase. Compare stock **after each boundary** in a disposable fixture. Never replay a purchase against a personal kitchen.

Run the narrowest applicable check from the project root. Use `node --test tests/unit/dinner-candidates.test.mjs` for reservations or `node --test tests/integration/source/shopping-purchases.test.mjs` for stock and purchase effects. To follow the whole example, with Chromium available:

```sh
pnpm test:e2e --project=desktop tests/browser/e2e/dinner-shopping.spec.ts -g 'shopping for a pantry pick exports'
```

Return **ingredient + scope → expected calculation → first differing value or label → smallest regression check**. A passing fixture establishes the calculation in that case, not that a household will understand the list or avoid a second trip.
