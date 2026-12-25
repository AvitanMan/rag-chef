---
type: object
cluster: pantry
universe: live
status: verified
reviewed: 2026-12-20
base: main@8c14f20
entity: app/lib/kitchen-types.ts
---

# Pantry batches and receipts

Two entries named rice can have different dates, locations and histories.
Match by food to find candidates. Use the batch ID to change stock.

| Record | Identity and role |
| --- | --- |
| [PantryStock](../../../app/lib/kitchen-types.ts#L49) | One physical batch with an ID, name and measure text. Dates, location and zested fruit count are optional. |
| [Shopping check](../../../app/lib/kitchen-types.ts#L105) | A week-scoped row key and a cycle ID for each new check. [Undo check](../../../app/lib/shopping-purchases.ts#L31) requires the same pending cycle. |
| [ShoppingPurchase](../../../app/lib/kitchen-types.ts#L122) | A receipt with its own ID and a snapshot of each new batch, linked to the originating key and cycle. The receipt survives list changes. |
| [PantryDeduction](../../../app/lib/kitchen-types.ts#L61) | The dinner completion records each affected pantry ID and before/after amounts. Zest and use of uncounted fruit have additional fields. |
| [Command receipt](../../../app/lib/kitchen-service.ts#L33) | Allows an identical command to recover its original result after a lost response. This also covers commands with no purchase. |

## What can count toward a dinner

[pantryAmountDetails](../../../app/lib/quantities.ts#L199) distinguishes a
measured amount, a note or missing amount, and zero. An eligible name match
can still need review. [pantryStockEligibility](../../../app/lib/quantities.ts#L212)
excludes zero and dates earlier than the date being checked. The entered
date itself is included. A missing date gives no use-soon credit.

## If the batch changes

Recheck [allocation and completion](../processes/ingredient-quantities.md)
and the [two Undo paths](../processes/ingredient-quantities.md#cooking-and-undo).
A later edit can invalidate a deduction preview or prevent removal of a
whole purchase. It must leave the [saved dinner's source](dinner-requirement.md)
and original purchase snapshot intact. See the [purchase and cooking sequence](../../../tests/integration/source/shopping-purchases.test.mjs#L403).
