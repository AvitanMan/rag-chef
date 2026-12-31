# Everyday dinner collection

This first set focuses on familiar meals with preparation included from the starting
ingredients. It adds eight original MIT-licensed recipes to the three existing
starters. These are authored recipes, **not kitchen-tested recommendations**. No
total cooking time, nutritional value, or dietary certification is invented.

| Dinner | Main ingredients |
| --- | --- |
| Garlic Tomato Pasta | Pasta, canned tomatoes, garlic, Parmesan |
| Creamy Garlic Mushroom Pasta | Pasta, mushrooms, cream, Parmesan |
| Paprika Chicken & Potato Tray Bake | Chicken breast, potatoes, onion, paprika |
| Chicken & Pepper Rice Bowls | Chicken breast, rice, pepper, canned tomatoes |
| Egg & Pea Fried Rice | Uncooked rice, eggs, peas, carrot, onion, soy sauce |
| Golden Potato & Onion Frittata | Eggs, potatoes, onion |
| Tuna & Tomato Pasta | Pasta, canned tuna, canned tomatoes, garlic |
| Tomato Skillet Eggs with Toast | Eggs, canned tomatoes, onion, garlic, bread |

The table is a summary, not a shopping list. Each recipe includes the complete
measured ingredient list for two and directions that work with the planned portions.
Chicken and egg doneness guidance references
[FoodSafety.gov](https://www.foodsafety.gov/food-safety-charts/safe-minimum-internal-temperatures).
Step-level checking times are not verified start-to-finish totals.

Open **Recipes → Everyday dinners → Add everyday dinners** to add the collection.
Fresh installations use **Load starter recipes**. Both use the existing durable,
idempotent starter job and original-content source policy. Existing imported recipes,
pantry, plans and favorites are retained. The evaluation corpus is not imported.

Cards explain the dish and distinguish pantry name matches from measured coverage
and expandable **Shopping needs**. The card shows up to two measured food
shortages in ingredient order. Expand the list for the remaining groceries,
seasonings and amounts to check. Change the dinner day and portions to compare
estimates before choosing; source quantities are the default. Other saved dinners
in the selected week reserve stock first, excluding the dinner being replaced.
Applicable personal amounts carry into both the preview and the saved dinner.
Comparing choices does not write kitchen state or call an AI model.

Each pantry dinner option uses at least one picked food and honors saved exclusions;
it can use a different subset of your picks than another option. Other pantry
food supports the recipe but does not introduce unrelated meals. After dinner
role and dislikes, Pantry and Everyday ranking favors confirmed use of food due
today through three days ahead, fewer unresolved food identities, fewer uncertain
food amounts, more picked foods, then measured coverage and stable title/ID ordering.
Everyday search retains exact-title priority. Partial and review-needed amounts
count as unresolved; unknown amounts earn no confirmed coverage or use-soon credit.
Salt, black pepper, water and a small explicit set of cooking oils are supporting
ingredients; overlap in these alone does not produce a dinner option, and the
app never assumes they are available.
Authored appliance requirements apply to the exact bundled versions; no total time
or dietary certification is inferred. Existing explicit metadata reviews take precedence.
Ingredient identity stays conservative: cooked rice is distinct from uncooked rice,
and chicken breast is not silently replaced by another cut. Unknown amounts do not
prevent a name match, but a match does not prove there is enough to cook.
Unselected freezer food does not improve discovery ranking. Shopping estimates
still account for the full remaining pantry and identify frozen coverage so its
preparation can be checked. The ranking describes readily usable food rather
than an exact number of groceries to buy.

The older Basic Lasagna is retained in the wider catalog. Its source review does
not establish cooking quality: it depends on separately prepared sauce and noodles
and includes whipped egg whites. It is not part of this everyday collection.

## One-week household cooking trial

For the small release pilot, use the [private scorecard](pilot.md) alongside these tables.

Cook these three dinners over one week. Use a private copy and leave this
template blank. Note the planned portions before cooking and the actual
yield after serving. For start-to-table time, start the clock at the first prep
step and stop when the food reaches the table. Mark a recalled estimate as such,
or leave it blank. A household timing is not a verified total for the catalog.

| Dinner | Planned / actual portions | Start-to-table time | Unexpected purchases | Confusing step | Make again? |
| --- | --- | --- | --- | --- | --- |
| Tomato Skillet Eggs with Toast | | | | | |
| Garlic Tomato Pasta | | | | | |
| Paprika Chicken & Potato Tray Bake | | | | | |

### Can a cook get from Pantry to the table without help?

With permission, ask the cook to enter what they have in their own words,
choose the dinner, and show what they would buy. Let them use their usual
route. Record the first shopping decision before offering help. After cooking,
note what they marked complete and whether Pantry changed as they intended.
Keeping Pantry unchanged is a valid choice.

| Attempt | Dinner | First shopping decision | Help or stopping point | Unassisted, helped or stopped | Pantry as intended? |
| --- | --- | --- | --- | --- | --- |
| 1 | | | | | |
| 2 | | | | | |
| 3 | | | | | |

Add a row for every new attempt, including restarts. Count unassisted completions
over all started attempts. Credit a completion when the cook gets the intended
groceries, serves dinner and records the intended Pantry outcome without help.
An unknown amount needs a check before it can count as enough. Leave uncertain
outcomes uncredited. Record any mistaken purchases or Pantry changes separately.

### Ten-minute debrief after the first dinner

**Decision for the interviewer:** Is there one part of this dinner worth changing,
or something that already worked and should stay? Let the cook tell the story
before showing the trial table or explaining how RAG Chef works.

| Time | Ask | Listen for |
| --- | --- | --- |
| 0–1 min | “Do you have ten minutes to talk about tonight’s dinner? Is it OK if I jot down a few anonymous notes?” | Notes are optional. Don’t record the conversation or ask for receipts, account details or a kitchen backup. |
| 1–7 min | “Walk me through the last dinner you chose, from deciding what to make to putting it on the table.” | Follow their sequence. If they mention shopping: “How did you decide what to buy?” If they didn’t shop: “What did you end up using?” Let “What happened next?” carry the story into cooking. |
| 7–10 min | Pick one moment they mentioned: “What did you expect then? What did you do next?” Paraphrase it back: “Did I get that right? What did I miss?” | If it went smoothly, ask what helped them make that decision. Don’t turn a successful meal into a search for a complaint. |

**Private note sheet:** Use a session code instead of a name. Mark what you saw
separately from what the cook remembers; leave unknown details blank.

| Session code / dish | Moment | What the cook expected | What happened and what they did next | Observed or recalled? |
| --- | --- | --- | --- | --- |
| | | | | |

**Afterward:** Choose one moment with a consequence for the cook. Write down
the observation separately from your explanation. For example, if they mention
an unexpected purchase, ask which ingredient line or list they used. Check that
line against the [dinner and weekly shopping behavior](guide.md) with a fictional
pantry before proposing a recipe, calculation or label change. If nothing got
in their way, note what helped and try the next dinner; no fix is required.
The cook can save a dinner they’d repeat to Favorites.
