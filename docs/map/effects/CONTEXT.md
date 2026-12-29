# Change impact for ingredient quantities

Pick the row closest to the proposed edit. Open its linked definition or
workflow step and check the current caller before relying on the map.

| Change | Follow the effect | Guard against | Existing check |
| --- | --- | --- | --- |
| [Parsing, names or units](../processes/ingredient-quantities.md#pantry-and-matching) | [parsePantryInput](../../../app/lib/pantry-input.ts#L49) → [normalizePlanningIngredient](../../../app/lib/quantities.ts#L381) → [canonicalIngredient](../../../app/lib/ingredient-identity.ts#L197) and [parseMeasure](../../../app/lib/measures.ts#L57) → [allocateMealStock](../../../app/lib/quantities.ts#L1018) | A matching name hides an unknown amount, counts a bunch as individuals or rewrites recipe text | [Counted and uncounted scallions](../../../tests/unit/pantry-semantics.test.mjs#L22) and [Everyday pantry lists](../../../tests/integration/source/everyday-recipes.test.mjs#L38) |
| [Servings or personal amounts](../objects/dinner-requirement.md) | [createPlannedMeal](../../../app/lib/kitchen-state.ts#L25) → [requirementsFor](../../../app/lib/quantities.ts#L544) → displayed need and deductions | Scaling a final override twice or applying an old personal amount to a new source | [Overrides](../../../tests/unit/quantities.test.mjs#L790) and [source version](../../../tests/unit/dinner-candidates.test.mjs#L226) |
| [Reservation order](../processes/ingredient-quantities.md#dinner-and-shopping) | [prepareDinnerComparison](../../../app/lib/dinner-candidates.ts#L82), [chefMealReadiness](../../../app/lib/chef-context.ts#L84), [shoppingGroups](../../../app/lib/quantities.ts#L1241) and [Fill's savedCoverageGuard](../../../app/lib/kitchen-planning.ts#L38) | Two dinners claim the same batch, a cooked meal still reserves stock or freezer preferences affect real availability | [Same-week reservations](../../../tests/unit/dinner-candidates.test.mjs#L145) and [freezer](../../../tests/unit/dinner-candidates.test.mjs#L197) |
| [Shopping filter or confirmation](../processes/ingredient-quantities.md#purchase-and-retry) | [useShoppingPurchases](../../../app/lib/use-shopping-purchases.ts#L34) → [RecordPurchase](../../../app/lib/kitchen-commands.ts#L176) → [applyBoughtItems](../../../app/lib/shopping-purchases.ts#L85) | The dinner view splits a weekly total, Bought changes stock or a hidden item enters review | [Shared rice, cancel, partial purchase and lost reply](../../../tests/browser/e2e/dinner-shopping.spec.ts#L608) |
| [Deduction or Undo](../processes/ingredient-quantities.md#cooking-and-undo) | [useDinnerCompletion](../../../app/lib/use-dinner-completion.ts#L60) → [CompleteDinner](../../../app/lib/kitchen-commands.ts#L160) → [completeMeal](../../../app/lib/quantities.ts#L1436) → [UndoDinner](../../../app/lib/kitchen-commands.ts#L171) | Stale deductions are applied, later edits are erased or an edited purchase is partially removed | [Changed batches](../../../tests/browser/e2e/dinner-flow.spec.ts#L374) and [both Undo operations](../../../tests/integration/source/shopping-purchases.test.mjs#L403) |
| [Receipt or revision handling](../objects/pantry-batch.md) | Pending write → [Kitchen execute](../../../app/lib/kitchen-service.ts#L33) → original receipt | A retry adds or deducts twice, or a changed payload reuses an ID | [Replay after later writes](../../../tests/integration/source/kitchen-command-persistence.test.mjs#L117) and [ID reuse](../../../tests/integration/source/kitchen-command-persistence.test.mjs#L184) |

## Focused commands

Run the relevant commands from the repo root. Check case names and counts.

**Ingredient matching.** [matchingFoodLabel](../../../app/lib/ingredient-identity.ts#L152)
handles “chopped” for [spring onion aliases](../../../app/lib/ingredient-identity.ts#L14).
In the [Pad Thai case](../../../tests/browser/e2e/dinner-shopping.spec.ts#L466),
three green onions and one purchased scallion cover four chopped green onions.
Check the shortage, purchase, opt-in deduction and Undo. Plain onions, chives
and a bunch must stay untouched. The source cases also cover shared reservations.

```sh
node --test --test-name-pattern='pasted green and spring onion|Pad Thai' tests/integration/source/pantry-input.test.mjs tests/unit/pantry-semantics.test.mjs
pnpm test:e2e --project=desktop tests/browser/e2e/dinner-shopping.spec.ts -g 'Pad Thai uses counted scallions'
```

The [Parmesan purchase](../../../tests/browser/e2e/dinner-shopping.spec.ts#L1059)
starts with 15 g of Parmesan. Buying the missing 15 g of Parmesan cheese
creates a second batch. Cooking and Undo must account for each separately.

**Broader changes.** The first command covers amounts and reservations,
the second purchase and completion rules, and the third persistent command replay.

```sh
node --test tests/unit/quantities.test.mjs tests/unit/pantry-semantics.test.mjs tests/unit/dinner-candidates.test.mjs
node --test tests/integration/source/shopping-purchases.test.mjs tests/unit/kitchen-commands.test.mjs
node --test --test-name-pattern='exact retries replay|reversible cooking receipt|one command ID cannot be reused' tests/integration/source/kitchen-command-persistence.test.mjs
```

For browser behavior, use the [two isolated workflow examples](../processes/ingredient-quantities.md#check-the-examples).
For changes to a cook's deduction decision or retry, run the [completion cases](../../../tests/browser/e2e/dinner-flow.spec.ts#L445).

```sh
pnpm test:e2e --project=desktop tests/browser/e2e/dinner-flow.spec.ts -g 'changed pantry deductions require a fresh choice|completion survives dual storage failure'
```

For a proposed change beyond these rows, use [change impact](../../../.agents/skills/ragchef-change-impact/SKILL.md).
Keep the scope and numbers visible when [diagnosing Shopping](../../../.agents/skills/ragchef-shopping-accuracy/SKILL.md).
