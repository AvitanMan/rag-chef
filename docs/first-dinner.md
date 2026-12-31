# What would you buy for Spinach Tomato Pasta?

For **two servings**, buy **60 g of spinach**. The recipe needs 100 g and the
example kitchen has 40 g. Its 200 g of pasta cover the full recipe.

## Try it on a phone or desktop

Use a [fresh local installation](../README.md#try-it) in a separate checkout
with an empty kitchen. Keep your own kitchen intact. This example uses an
original RAG Chef starter and needs no sign-in or AI model.

1. If the starter recipes aren’t loaded yet, select **Load starter recipes**
   and wait for the recipe cards. Loading them leaves Pantry and the dinner
   plan empty.
2. Open **Pantry**. Under **Add ingredients**, paste these six lines together.

   ```text
   200 g pasta
   40 g spinach
   400 g canned chopped tomatoes
   15 ml olive oil
   2 cloves garlic
   2000 ml water
   ```

3. Select **Add to pantry** to review the six rows. **Confirm ingredients**
   saves them. Wait for **Saved**, then scroll to **What would you like to
   use?** to see the amounts on hand.
4. Open **Recipes**. On **Spinach Tomato Pasta**, select **Choose for
   tonight**. This saves the only dinner in the plan and leaves stock
   unchanged. Keep **2 servings**. Under **What’s missing?** look for
   **5 covered, 1 partial** and **spinach: 60 g**.
5. Scroll down if needed and open **Recipe details**.
   Under **Ingredients for your dinner**, check
   **200 g** of pasta and **100 g** of spinach. Close the details.
6. Select **Shop for this dinner**. **For this dinner** shows one
   unchecked item, **spinach 60 g**. Use **Back to dinner** to check the
   same shortage, then reopen Shopping. Select **Whole week → See
   calculation**. The plan needs 100 g and Pantry has 40 g. With only
   one dinner planned, both lists agree. Opening these views leaves stock
   unchanged.
7. Check **spinach**. Shopping saves the checkmark and shows **0 items
   left**. Pantry still has 40 g.
8. Select **Add bought items to pantry**. In **Review your purchases**,
   leave the amount bought at **60 g**. Reviewing the amount leaves
   stock unchanged. **Confirm pantry additions** records a new batch.
   Look for **Added 60 g of spinach to Pantry.**
9. Open **Pantry**. If it returns to the pasta batch, scroll up to
   **What would you like to use?** Spinach now totals **100 g**.
   Select **Details** on its row to see the original 40 g and the new
   60 g, then close the panel.
10. Open **Chef**. With all six ingredients covered, select **Cook dinner**.
    Stop at **Step 1**, which asks you to chop the garlic and wash the
    spinach. The dinner stays planned and all 100 g of spinach remain
    in Pantry.

## Screenshots

| What to check | Phone | Desktop |
| --- | --- | --- |
| Empty kitchen and starter option | [Phone](images/first-dinner/mobile/01-empty.png) | [Desktop](images/first-dinner/desktop/01-empty.png) |
| Pantry entries before confirming | [Phone](images/first-dinner/mobile/02-review.png) | [Desktop](images/first-dinner/desktop/02-review.png) |
| Six saved amounts | [Phone](images/first-dinner/mobile/03-pantry.png) | [Desktop](images/first-dinner/desktop/03-pantry.png) |
| Saved dinner for two | [Phone](images/first-dinner/mobile/04-dinner.png) | [Desktop](images/first-dinner/desktop/04-dinner.png) |
| Recipe amounts for two | [Phone](images/first-dinner/mobile/05-amounts.png) | [Desktop](images/first-dinner/desktop/05-amounts.png) |
| Dinner shopping list | [Phone](images/first-dinner/mobile/06-shopping.png) | [Desktop](images/first-dinner/desktop/06-shopping.png) |
| Weekly calculation | [Phone](images/first-dinner/mobile/07-week.png) | [Desktop](images/first-dinner/desktop/07-week.png) |
| Checked spinach | [Phone](images/first-dinner/mobile/08-checked.png) | [Desktop](images/first-dinner/desktop/08-checked.png) |
| Purchase review | [Phone](images/first-dinner/mobile/09-purchase-review.png) | [Desktop](images/first-dinner/desktop/09-purchase-review.png) |
| Confirmed 60 g addition | [Phone](images/first-dinner/mobile/10-confirmed.png) | [Desktop](images/first-dinner/desktop/10-confirmed.png) |
| 100 g of spinach on hand | [Phone](images/first-dinner/mobile/11-stock.png) | [Desktop](images/first-dinner/desktop/11-stock.png) |
| First cooking step | [Phone](images/first-dinner/mobile/12-cooking.png) | [Desktop](images/first-dinner/desktop/12-cooking.png) |

## Replay in disposable kitchens

With dependencies and Playwright Chromium installed, run `pnpm test:first-dinner`
from the repository root. It starts separate empty kitchens for desktop and
phone-sized Chromium, makes the model unavailable, and checks the saved kitchen
alongside the visible amounts. Each run prints its artifact directory under
`output/playwright/first-dinner-*`. Open the numbered PNGs in
`test-results/*-desktop/` or `test-results/*-mobile/` to follow the steps.

This is a simulated shopping example. No household data or cooking trial was
used.
