---
type: process
status: verified
reviewed: 2026-12-20
base: main@8c14f20
consumes: [../objects/dinner-requirement.md, ../objects/pantry-batch.md]
produces: [../objects/dinner-requirement.md, ../objects/pantry-batch.md]
---

# Follow an ingredient from Pantry to Undo

Start with a [dinner requirement](../objects/dinner-requirement.md), a date
and the [physical batches](../objects/pantry-batch.md). Compare the following
values in order. The first difference tells you where to investigate.

## Pantry and matching

1. [parsePantryInput](../../../app/lib/pantry-input.ts#L49) uses
   [normalizePlanningIngredient](../../../app/lib/quantities.ts#L381) to
   keep food names together in “3 green onions” and “1 bell pepper”.
   [matchingFoodLabel](../../../app/lib/ingredient-identity.ts#L152)
   and [canonicalIngredient](../../../app/lib/ingredient-identity.ts#L197)
   match the recipe's “chopped green onions” to scallions while preserving
   the recipe wording. Keep plain onions and chives separate.
2. [parseMeasure](../../../app/lib/measures.ts#L57) identifies the quantity
   and dimension. [allocateMealStock](../../../app/lib/quantities.ts#L1018)
   works on copies, checks dates and gives compatible batches measured credit.
   A bunch of scallions cannot supply a count of individual onions. Check
   [stockCreditFactor](../../../app/lib/quantities.ts#L673) for explicitly
   supported equivalents before changing unit conversion.

## Dinner and Shopping

3. [requirementsFor](../../../app/lib/quantities.ts#L544) scales the planning
   copy, keeping dinner overrides final. For a candidate,
   [prepareDinnerComparison](../../../app/lib/dinner-candidates.ts#L82)
   reserves the other same-week dinners against the full Pantry before
   applying freezer preferences. For a saved dinner,
   [RagChefApp](../../../app/components/RagChefApp.tsx#L506) passes the other
   meals to [chefMealReadiness](../../../app/lib/chef-context.ts#L84).
   Reviewed citrus and chickpea options have special chronological handling.
4. [shoppingForWeek](../../../app/lib/shopping-purchases.ts#L15) calls
   [buildShoppingList](../../../app/lib/quantities.ts#L1399).
   [shoppingGroups](../../../app/lib/quantities.ts#L1241) uses
   [allocateStockForMeals](../../../app/lib/quantities.ts#L1141) to spend
   each virtual balance once across uncooked dinners in date order.
   [useShoppingPurchases](../../../app/lib/use-shopping-purchases.ts#L29)
   filters weekly rows by `mealDates`. The [shared total label](../../../app/components/ShoppingView.tsx#L159)
   explains why the amount stays the same when switching views.

**Rice example.** Tomato Rice and Salmon Bowl each need 200 g. With 100 g on
hand, the other dinner reserves all 100 g when estimating Tomato Rice, so
tonight needs **200 g**. Shopping shows **300 g** in either scope because
the week needs 400 g and only 100 g is available. Both calculations leave
the physical 100 g untouched.

## Purchase and retry

5. [setShoppingItemBought](../../../app/lib/shopping-purchases.ts#L37)
   records a check and cycle. Canceling [purchase review](../../../app/components/PurchasePreview.tsx#L62)
   leaves stock alone. [confirmPurchases](../../../app/lib/use-shopping-purchases.ts#L64)
   checks scope and sends `RecordPurchase`. [applyBoughtItems](../../../app/lib/shopping-purchases.ts#L85)
   [revalidates the drafts](../../../app/lib/shopping-purchases.ts#L68)
   and adds separate batches with a receipt.
6. If the cook confirms **150 g**, Pantry now has 100 g plus 150 g and the
   week is still short 150 g. On a lost reply, [the client](../../../app/lib/use-kitchen.ts#L296)
   keeps the command pending until it receives a matching acknowledgement.
   [Kitchen execute](../../../app/lib/kitchen-service.ts#L33) looks up the
   same command ID and request hash before rejecting a stale revision.
   Retry must leave one purchase and one new batch.

## Cooking and Undo

7. [Finish cooking](../../../app/lib/use-cooking-workspace.ts#L95) opens
   dinner review only for a planned meal. [useDinnerCompletion](../../../app/lib/use-dinner-completion.ts#L38)
   defaults to keeping Pantry unchanged. [consumptionPreview](../../../app/lib/quantities.ts#L1430)
   allocates against today's physical stock. Changed selected rows require
   a [fresh decision](../../../app/lib/use-dinner-completion.ts#L66).
   [CompleteDinner](../../../app/lib/kitchen-commands.ts#L160) checks the meal
   and fingerprint. [completeMeal](../../../app/lib/quantities.ts#L1436)
   records before/after amounts only when deductions are selected.
8. [UndoDinner](../../../app/lib/kitchen-commands.ts#L171) checks the completion
   ID and [restores the consumed quantities](../../../app/lib/quantities.ts#L1459)
   while preserving later edits. [Undo purchase](../../../app/lib/shopping-purchases.ts#L104)
   removes the whole purchase only if every purchased batch still matches.

**Scallion example.** For four chopped green onions, add three counted
green onions and confirm a purchase of one. With deductions selected,
cooking uses those two batches. Undo cooked restores both and keeps the
purchased batch in Pantry. The uncounted bunch stays untouched throughout.

## Check the examples

Run the [rice retry](../../../tests/browser/e2e/dinner-shopping.spec.ts#L608)
and [scallion Undo](../../../tests/browser/e2e/dinner-shopping.spec.ts#L466)
cases in the disposable desktop project from the repo root.

```sh
pnpm test:e2e --project=desktop tests/browser/e2e/dinner-shopping.spec.ts -g 'Pad Thai uses counted scallions|shopping for a pantry pick exports'
```

For matching alone, check the [input parser](../../../tests/integration/source/pantry-input.test.mjs#L51)
and [counted versus uncounted stock](../../../tests/unit/pantry-semantics.test.mjs#L22).
See [focused commands](../effects/CONTEXT.md#focused-commands) for these
and the changed deduction cases. These examples use synthetic data.
