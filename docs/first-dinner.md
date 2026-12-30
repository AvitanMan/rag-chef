# What would you buy for Spinach Tomato Pasta?

For **two servings**, buy **60 g of spinach**. The recipe needs 100 g and the
example kitchen has 40 g. Its 200 g of pasta cover the full recipe.

## Try it on a phone or desktop

Use a [fresh local installation](../README.md#try-it) in a separate checkout
with an empty kitchen. Keep your own kitchen intact. This example uses an
original RAG Chef starter and needs no sign-in or AI model.

1. Select **Load starter recipes**. Wait for recipe cards to appear. This
   adds recipes to the catalog and leaves Pantry and the dinner plan empty.
2. Open **Pantry → Add ingredients**. Paste these six lines together.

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
5. Open **Recipe details**. Under **Ingredients for your dinner**, check
   **200 g** of pasta and **100 g** of spinach. Close the details.
6. Select **Shop for this dinner**. **For this dinner** shows one
   unchecked item, **spinach 60 g**. Use **Back to dinner** to check the
   same shortage, then reopen Shopping. Select **Whole week → See
   calculation**. The plan needs 100 g and Pantry has 40 g. With only
   one dinner planned, both lists agree. Opening these views leaves stock
   unchanged.

| Check | Phone | Desktop |
| --- | --- | --- |
| Dinner for two | [Dinner](images/first-dinner/mobile/04-dinner.png) | [Dinner](images/first-dinner/desktop/04-dinner.png) |
| Weekly calculation | [Shopping](images/first-dinner/mobile/07-week.png) | [Shopping](images/first-dinner/desktop/07-week.png) |

## Replay in disposable kitchens

With dependencies and Playwright Chromium installed, run `pnpm test:first-dinner`
from the repository root. It starts separate empty kitchens for desktop and
phone-sized Chromium, makes the model unavailable, and checks the saved kitchen
alongside the visible amounts. Each run prints its artifact directory under
`output/playwright/first-dinner-*`. Open the numbered PNGs in
`test-results/*-desktop/` or `test-results/*-mobile/` to follow the steps.

This is a simulated shopping example. No household data or cooking trial was
used.
