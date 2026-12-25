---
type: object
cluster: dinner
universe: live
status: verified
reviewed: 2026-12-20
base: main@8c14f20
entity: app/lib/quantities.ts
---

# Dinner requirements and Shopping rows

One saved dinner can contribute to several weekly rows. Several dinners can
also share one row. The recipe describes what to cook. The row describes
what is still missing.

## From a source line to a required amount

- [PlannedMeal](../../../app/lib/kitchen-types.ts#L81) keeps the recipe
  snapshot, optional planning copy, servings, batches and overrides by
  ingredient index. [createPlannedMeal](../../../app/lib/kitchen-state.ts#L25)
  clones the source. Older dinners may lack the planning copy, so read via
  [mealPlanningIngredients](../../../app/lib/quantities.ts#L390).
- [personalAmountsMatch](../../../app/lib/quantities.ts#L441) checks content
  hash, reference yield and original names at their indexes. Later changes to
  personal defaults leave a captured dinner intact.
- [requirementsFor](../../../app/lib/quantities.ts#L544) skips cooked dinners,
  scales source or captured personal measures and treats a dinner override as
  the final amount. Preserve the [chosen chickpea form](../../../app/lib/quantities.ts#L515)
  and review ambiguous choices before counting them.

## From requirements to a list

[ShoppingItem](../../../app/lib/quantities.ts#L68) carries `requiredMeasure`,
`pantryMeasure` and `measure`. For a measured rice row these mean the total
required, the amount covered and the remaining shortage. `mealDates` selects
the relevant dinners. `sources` identifies contributing lines for review.
[shoppingGroups](../../../app/lib/quantities.ts#L1361) builds the quantity-sensitive
key and [shoppingForWeek](../../../app/lib/shopping-purchases.ts#L15) scopes it
to a week. A new shortage can yield a new key while the old purchase stays in history.

## If the amount changes

Recheck [dinner estimates and the shared list](../processes/ingredient-quantities.md#dinner-and-shopping),
including checked rows and open purchase previews. Editing a dinner amount
must leave the source directions and [physical batches](pantry-batch.md)
intact. See [scaling and override tests](../../../tests/unit/quantities.test.mjs#L790).
