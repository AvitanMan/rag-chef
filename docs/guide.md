# RAG Chef operating guide

[Back to the project](../README.md) · [Evaluation](evaluation.md) · [Pantry semantics](pantry-semantics.md)

## Quick start

### Requirements

- Node.js **22.13 or newer** (Node 22 is selected in `.nvmrc`) and
  **pnpm 11.25.0**, pinned in `package.json`.
- **Ollama**, optional, for local AI and semantic search.
- **Python 3.10 or newer**, only for collecting recipes with Scrapling.

### Start the app

From the project directory:

```bash
pnpm install --frozen-lockfile
pnpm db:migrate
pnpm dev
```

Open [localhost:3000](http://localhost:3000).

The app opens on **Chef**. If tonight already has a saved dinner, its panel
shows portions, measured pantry coverage, missing ingredients, and **Cook dinner**.
Otherwise, choose an instant suggestion or ask Chef for ideas. **Choose for
tonight** saves the dinner and shows that panel without visiting Plan or a date
picker. Recipes uses the same selection action. **Dinner day and portions** is
shared across Chef, Pantry dinner results, and Recipes; choose another day before
selecting when needed. Pantry picks stay selected when the day changes.
Source quantities are the default, and unknown yields use recipe batches.
If a dinner choice cannot be applied, its options or replacement review stay open
with an error. The app only reports the dinner saved after accepting the change.

In **Recipe details → Personal amounts**, save measured quantities for the
source's serving yield, or one recipe batch when yield is unknown. For example,
300 g saved for four source servings becomes 150 g for a two-serving dinner.
Blank fields inherit the source amount. **Cancel** discards drafts and **Reset
to source amounts** clears the defaults. Invalid or unmeasurable entries stay
in the editor until corrected.
An unsuccessful save or reset also keeps the draft editable. Re-saving unchanged
personal amounts does not create another kitchen change.

Personal amounts apply to new selections, **Cook again**, automatic planning,
and pantry-readiness previews. Existing dinners and explicit dinner copies keep
their captured quantities. Final dinner overrides take priority. Labels identify
personal calculations separately from source quantities and dinner overrides;
source directions, ingredient identities, yield, diet eligibility, and verified
times stay unchanged. If source ingredients, yield, directions, or notes change,
previous personal amounts remain visible but inactive. Enter and save amounts
against the current rows to use them again. Kitchen backups and recovery drafts
include these defaults and show changes before replacement.

**Change dinner** searches for a replacement while keeping the saved meal.
**Cancel change** returns to it; replacing an occupied day still needs confirmation.
Locked and cooked dinners stay protected. **Adjust amounts** changes your saved
dinner, while **Recipe details** provides original directions, sources, and
**Ask Chef about this recipe**. Recipe cards keep one primary selection action.

The dinner panel shows what the selected meal still needs after reserving stock
for other saved dinners that week. Unclear amounts stay marked for review. You
can start cooking with ingredients still on the list.

Choose **Shop for this dinner** beside a saved dinner’s shortages. Shopping
opens with the meal title focused and **For this dinner** selected. A cooked
dinner offers **Weekly shopping**. The list includes weekly shopping rows for ingredients
that dinner uses. Each row shows the whole week's shortage. For example, if two
dinners together need another 300 g of rice, the rice row shows 300 g in either
view. Checking it marks that weekly row bought. Use **Whole week** to see the
rest of the list. Opening Shopping from Plan or the main navigation starts with
the whole week.

From either view, **Back to dinner** returns to the meal that opened Shopping.
After you confirm a pantry purchase, the dinner panel uses the new stock to
update its missing amounts. If the meal was replaced, removed, or cooked while
Shopping was open, the list returns to the whole week.

Recipe search, filters, and list position stay intact during the current session.
Return links preserve the originating plan or recipe browser, and browser Back
and Forward restore the section and dinner context. Back closes recipe details
and returns focus to the recipe you opened. Forward reopens those details if the
recipe or saved dinner is still available. Reloading starts at today’s
dinner. Browsing and choosing dinner do not require an AI model.

Chef opens with up to three **Pantry picks**, or **Dinner ideas** when your pantry
is empty. It compares the eligible catalog locally for the selected day and
portions, using the same priorities as Favorites. After dinner role and dislikes,
it favors measured use of food due soon, then fewer ingredients to buy or check.
Each pick shows its shortage or coverage after reservations for other dinners.
Unknown amounts stay marked for review. Open **Shopping needs** for the quantities
and **View recipe** to inspect the source. From the opening screen, selecting
an occupied day opens its saved dinner. While searching for a replacement or
previewing a serving count, changing the day keeps the picks and portions in view.
On phones the picks come before **Use soon**.

Use **Find my dinner** for a specific request, or leave it
blank for the default pantry-dinner question. Weekly filling stays on **Plan**.
Natural questions such as “What can I cook with eggplant?” request dinner
choices; questions about a pinned recipe continue to use that source.
The **Dinner request** field gives examples for finding dinner and narrowing the
current ideas. Choose **Ask about this recipe** directly on a Chef card to switch
to that recipe’s questions; no drawer is needed. The question field then shows
the recipe name and examples about ingredients, numbered steps, or substitutions.
Use **New dinner search** to return to dinner ideas. Cooking-step help has its own
example and identifies whether it can use the current source step or the full recipe.
After a request, the answer and recipe choices come first. Source links and a
short original excerpt stay visible on cards. Expand **How Chef found this** for the actual retrieval method,
catalog and shortlist counts, requirement exclusions, and whether an AI answer
or a catalog fallback was used. **Recipe evidence** puts source excerpts and
original links beside the answer. Cited excerpts are copied from the source;
fallback excerpts are explicitly labeled as retrieved recipe text. Open an
evidence title to inspect the full recipe. No confidence percentage is implied.
Choosing a day keeps that target visible in Chef and Recipes. Every selection
uses **Choose for tonight** or **Choose for [day]**, then opens the saved dinner
panel. Opening recipe details is optional. A single source method starts cooking
directly; recipes with multiple methods show one inline choice first.

**Ask Chef about this recipe**, inside recipe details, pins a discussion to one approved source recipe.
Selecting a recipe clears dinner-search refinements; saved profile exclusions
still apply to the discussion.
Follow-up questions retain the latest three question/answer pairs while navigating
between Chef, recipe details, and cooking. Earlier questions are collapsed;
reloading starts a new discussion. **New dinner search** (or **Change dinner** from a saved dinner) clears the recipe,
portions, and refinements; the selected dinner day stays selected, including
after switching between Chef and Recipes. Use **Cancel selection** to clear it.
Chef uses one question field: after discovery, **Update dinner ideas** applies a refinement
and immediately searches again. New questions outside a pinned recipe become
the current search for later refinements and chip removal. Refinements are limited
to 200 characters; an oversized draft stays editable with an error, preserving
the current choices until corrected. Removable refinement chips also refresh results
when removed and cannot relax saved exclusions. A pinned recipe changes this
same field into a follow-up question. Return links lead back to the originating
plan day or recipe browser, keeping the current search and list position.

Chef uses saved, measured pantry stock for its request estimates, after reserving
stock for other saved dinners in the target week. A replacement preview releases
the dinner being replaced and applies the selected portions; cooking help uses
the saved dinner's actual amounts. Cards distinguish covered,
partial, missing, and review-needed requirements; unknown yields use recipe
batches. **Cook for** changes deterministic planning quantities, while Chef's
substitution advice remains separate and never rewrites a meal.

For a saved dinner, quantity-only questions show **Your dinner amounts** using
those same calculations. Serving changes scale source or captured personal
amounts; an explicit saved override remains final. Labels identify each basis,
while original ingredient evidence stays visible separately. These answers work
with the AI provider offline and make no generation or verification call.
Unclear measures or ingredient names ask for clarification. Questions about the
original source, cooking technique or substitutions keep their source-grounded
answering path. Factual answers do not add a recommendation shortlist.

Cooking has **Ask about this step** inside its existing scrolling area. Questions
use the pinned recipe and original step references, leaving timers and progress
running. Discovery refinement chips stay with their dinner search and are not
applied to cooking help. Saved profile exclusions still apply. If an older
session cannot be matched to a source direction, Chef asks which step you mean.
Changed dinner portions, source versions,
or source permissions are rechecked before an answer. Saved directions remain
available when Chef cannot verify a version. Relevant source steps retain their
original IDs, and an omitted step cannot be cited as supplied evidence.
In Cooking, “step 2” means step 2 of the method on screen. When the direction
clearly gives the requested time or doneness cue, Chef can answer directly
with the model offline. Open **Source for this answer** to read the exact
wording. If a step times the rest and leaves the bake untimed, Chef identifies
the missing bake time. When a saved dinner changes an ingredient amount, Chef
labels the saved total separately from the quantity in the original direction.

For questions about boiling or simmering, a relevant Wikibooks technique
definition follows the recipe instruction. When you ask how to carry out a
step and the recipe or reviewed guide leaves a gap, Chef may also offer one
model-generated **Chef tip**. A local check reviews that suggestion against the
step and your household restrictions. You can still read the source answer
when the suggestion is unavailable.

After you advance one step, open **Earlier advice** to reread your last
verified question and answer from the preceding step. Its step number,
source excerpt and original link stay with that answer. Optional tips are
left out. Rereading keeps your current draft, answer and timer in place
without asking Chef again. **Close earlier advice** or Escape returns
focus to the heading.

Only the previous step is available. Leaving cooking, changing methods,
replacing the session, going back or completing the dinner clears the advice.
The exchange stays out of saved progress and backups.

[See Earlier advice during a timer](images/earlier-advice.png) · Synthetic cooking example

If local Ollama verification rejects a focused step answer, Chef makes one
correction attempt using the same evidence and verifies that replacement too.
Unsupported replacements remain withheld; this does not add paid-provider calls.

**Finish cooking** opens a final review inside the existing cooking workspace.
For a saved dinner, **Mark cooked without cooking mode** under **More options** in
Plan opens the same review. Pantry deductions start off. Select **Deduct pantry
amounts** to see how much each batch will contribute and how much will be left.
For example, if a dinner uses 80 g from a 500 g pack, the review shows 80 g to
use and 420 g left. Match multiple batches to Pantry Details by batch number,
storage location and entered use-by date. If one of the reviewed batches changes
while this screen is open, select deductions again to review the new amounts,
or choose **Keep pantry as entered**. Then mark the dinner cooked.

In cooking mode, **Back to directions** preserves the step and timer. From Plan,
**Back to Plan** returns to the saved dinner on the schedule. **Mark dinner cooked**
removes the meal’s remaining shopping needs and returns to its dinner panel,
where **Pantry changes** shows what the dinner used and how much was left at
the time. **Undo cooked** remains available there.

The receipt appears once the kitchen confirms the save. **Next dinner** names
the next planned meal and shows what it still needs. If two dinners each need
200 g of rice and you have 300 g, deducting tonight’s rice leaves 100 g in
Pantry and 100 g to buy for the next dinner. Skipping deductions leaves
300 g recorded, enough for that dinner.

Use **Shop for** followed by the dinner name to open its shopping items.
The weekly total can include other dinners. Recording a purchase in Pantry
updates coverage. **Back to receipt** returns to the shopping button or,
if the dinner is now covered, to the updated heading. Undoing the cooked
dinner keeps subsequent purchases.

[See a dinner receipt](images/cooking-receipt.png) · [Open the matching shopping list](images/receipt-shopping.png)

The session is retained until the completion is recoverable in browser storage
or saved to this Mac. If both fail, keep the review open and use **Retry save**.
Changed dinner snapshots cannot be completed from an old cooking session.
If completion cannot be applied, the review keeps its choices and the cooking
step so you can go back or try again; it does not deduct stock or mark the meal cooked.
Reloading during the review resumes the last source step. Unplanned cooking can
finish without adding a meal or changing the pantry. Replacing another saved
cooking session still requires confirmation.

### Populate a fresh installation

Use **Load starter recipes** on Chef or Recipes to add eleven original MIT-licensed
recipes (the original three starters plus eight everyday dinners) without a model, account, or external download. Retrying is safe and does
not add duplicate recipes. The action changes only the catalog.

For an existing collection, choose **Recipes → Everyday dinners → Add everyday dinners**.
This adds the bundled collection without removing imported recipes or changing your
pantry, saved dinners or favorites. The everyday tab keeps these eight familiar meals
together; saved exclusions, search and time filters still apply. Recipes are original
and have not been kitchen-tested, and no verified total cooking time is claimed.

Recipe collection cards show **Have**, **Missing**, and **Also check**. Pantry
dinner options distinguish **Uses your picks** from **Also have**. **Also check**
keeps missing salt, black pepper, water and common oils visible. No ingredient is
assumed to be in your pantry. Pantry results and the Everyday dinners collection
show up to two measured food shortages in recipe order for the selected day and
portions. When only seasoning is short, its measured deficit leads the card.
Unknown amounts and relevant frozen-stock preparation stay visible beside the
choice. Expand **Shopping needs** for the ingredient breakdown and reservations
for other dinners that week. Comparing choices does not save a dinner.
After dinner role and dislikes, these two views favor confirmed use of food due
within three days, fewer unresolved food ingredients, fewer uncertain food amounts,
more picked foods, and measured coverage. Exact-title search still comes first
in Everyday dinners. Duplicate ingredient lines cannot inflate the match.
[Collection contents and cooking feedback](everyday-dinners.md).

**Favorites** and **Cook again** show the same measured estimate before you choose.
On a cooked dinner, choose **Save favorite** to keep the recipe in your household’s
Favorites. **Remove favorite** leaves the dinner marked cooked. **Undo cooked**
keeps your favorite.
Favorites uses the Everyday dinners ranking, with exact title matches first.
Cook again shows each dish once, most recently cooked first. Both use the
current recipe and your selected portions for the new dinner.

In either collection, open **Filters → Pantry covers all amounts** to show dishes
whose ingredients, including seasonings, are fully covered after reservations.
Measured freezer stock counts and carries a preparation note. A recipe with an
unknown yield is checked as one batch. **Clear pantry filter** keeps your search,
reviewed-dinner choice and time limit. Switching between Favorites and Cook
again keeps this filter. Opening All recipes or Everyday dinners clears it.

Collected recipes are local database content, **not a checked-in seed dataset**.
A fresh checkout does not include the recipe collection built on this Mac.

With the app running, use another terminal to import the small, curated TheMealDB
prototype catalog and inspect its status:

```bash
curl -X POST http://localhost:3000/api/admin/catalog
curl http://localhost:3000/api/admin/catalog
```

The POST fetches and saves recipes, then attempts to compute embeddings. An AI
failure does not discard saved recipes. Use the reviewed Wikibooks importer below
to expand the catalog.

### Enable local AI

With Ollama installed, pull the default models and keep Ollama running:

```bash
ollama pull qwen3.5:9b
ollama pull nomic-embed-text
```

For optional configuration overrides, copy the example without overwriting an
existing local configuration:

```bash
cp -n .env.example .env.local
```

Edit the local file and restart the app. Model choices already saved in your
browser can be changed in **Settings**. For the optional OpenAI provider, configure
a server-side key and a model available to your account, then select it in Settings.
Keep keys out of browser code, `NEXT_PUBLIC_` variables, and version control.
The standalone `pnpm start` preview reads Wrangler configuration from `.dev.vars`;
copy `.env.example` there instead when configuring that mode. Both local files
are ignored. Maintenance scripts read exported shell variables rather than
automatically loading either file.

### Production-style local preview

```bash
pnpm build
pnpm start
```

This still runs locally; it does not deploy the app. Stop `pnpm start` before
running a direct `pnpm build`, which replaces its served files. Tests build
disposable copies and leave this preview and its database untouched.

## Planning and shopping rules

### Use food that is due soon

Chef’s **Use soon** section shows up to five nonzero pantry batches with entered
use-by dates from today through three days ahead, including unknown amounts;
its **Review pantry** link opens the **Use soon** filter in Pantry. When there
are no due-soon or past-dated batches, its empty-state link opens **No date
entered** instead: undated food may still need attention. These links navigate
to Pantry, rather than starting the guided stocktake described below. These are
entered planning dates, not food-safety assessments. Select an ingredient to see
three matching dinners, then use **Show more dinners** for further matches. Normal dinner selection, replacement
confirmation, cooking, and optional pantry deductions still apply.

Suggestions respect saved allergies, diet, and equipment requirements and match
normalized ingredient identity; cooked and uncooked rice remain distinct.
Estimates reserve quantities for other saved dinners in the selected week before
calculating the new dinner. The dinner being replaced does not reserve stock.
Confirmed use of the selected pantry batch ranks first, followed by reviewed
mains, measured pantry coverage, and title. Unknown quantities or incompatible
units show **Check amount**, and fully reserved items are explained rather than
presented as available. Changing the dinner day or portions updates estimates.
A date after the item’s entered use-by date produces no suggestions for that item.

**Review this item** opens its pantry batch for amount/date edits or reversible
removal. **Past entered date** items remain in physical on-hand totals but are
excluded from planning availability and require manual review; dates are never
extended automatically. Date groups refresh when
the local day changes. No ratings, shelf-life predictions, or model calls are
needed for this flow. Cooking deductions remain optional and off by default.


Use the **Dark mode** toggle in the top bar or cooking header to switch themes.
The app follows your system preference until you choose a theme, then remembers
that choice in this browser. Theme preferences are separate from kitchen backups.

An empty week offers optional preferences and pantry shortcuts beside a short
next-step hint. One **Today’s dinner** card offers cooking, changing dinner, and
shopping actions. Mobile week entries are compact; **Fill options** contains
advanced filling preferences. **Today’s dinner** gives immediate access to tonight;
saving a dinner opens its Chef panel. Recipe selection defaults to today;
choose a historical or future date in the shared dinner context when needed.
Occupied dates require replacement confirmation.

**Plan with Chef** sits beside the week on desktop. On a phone, open **Chat with
Chef** from Plan. Ask “Why do I need more rice?”, then try “I bought 100 g of
rice” and “Make it 75 g instead.” The preview shows the pantry change and the
weekly shopping difference. **Apply changes** saves the reviewed proposal.
**Discard** clears it. Before sending a change, Plan chat saves its recovery
details in this browser. If browser storage is full or unavailable, the proposal
stays open so you can restore storage and retry. If a submitted save is
interrupted, **Check save** checks the original request. Each week’s
conversation resumes in the same browser.

If Chef pauses an edit for clarification or a reply is interrupted, the previous
proposal stays visible. Answer Chef, resend the interrupted message, or choose
**Keep previous proposal** to review the earlier version. To compare shopping
before deciding, ask “If I apply this purchase and make Friday’s dinner for
three, how much rice will I need?” The answer leaves the proposal in place.

With one purchase in review, you can ask what you still need to buy if you
apply it or skip it. When the wording leaves that choice open, Chef shows
both shopping totals. For a 200 g purchase, “How much would a quarter be?”
answers 50 g and keeps 200 g in review. “Make it a quarter of that” changes
the preview to 50 g. The pantry updates when you choose **Apply changes**.

For a partial delivery, ask “What if only 30 g is delivered?” With 100 g of
rice on the list and 75 g in review, Chef shows what remains to buy with no
delivery (100 g), a 30 g delivery (70 g) and the full delivery (25 g). The
proposal stays at 75 g. To record the smaller delivery, say “Change the rice
purchase to 30 g,” review it and choose **Apply changes**. If the response
is lost, reopen Plan chat and choose **Check save**. In Shopping, expand
**Pantry additions** to see the receipt or undo it.

[See the partial delivery comparison](images/plan-chat-delivery.png)

With the kitchen server running and the model offline, Chef can explain measured
shortages, suggest dinners, move or swap them, change portions, adjust pantry
stock, check off groceries, and review purchases or cooking completion. A
checkmark records that a shopping item was bought. Recording a purchase adds the
actual amount as a new pantry batch. If another household member records a
purchase for the same item while you are reviewing it, Chef asks you to check
the updated shopping list before proposing a further purchase. Pantry deductions
when completing a dinner are optional.

In **Settings**, cooking preferences come first. Enter allergies and dislikes as editable chips: Enter,
comma, or leaving the field saves an ingredient. Select a chip to edit it, or
use its × button to remove it.

In **Pantry**, start with a simple saved list organized by **All**, **Fridge**,
**Freezer**, **Cupboard**, and **Spice rack**. **All** opens first in a new app session. **Unsorted**
appears when saved batches have no location, including older pantry entries.
Opening a tab never assigns or moves stock. Locations describe where you keep
food; they do not establish its condition, temperature, or readiness to cook.
Your chosen location is remembered while the app stays open, including a return
from dinner ideas. Back and Forward restore the location belonging to that
navigation entry. This view choice is not saved in your kitchen or backup and
does not become a persistent preference after reload.

Enter names separated by commas or new lines, such as `rice, tomatoes, garlic`.
On a populated pantry, open **Add ingredients** when you need it. It opens
automatically for an empty pantry, an unfinished addition draft, or an addition
error. Closing and reopening it keeps the draft and its location choices.
Chef's quick-add uses the same draft and preserves separate ingredient lines.
Adding or reordering other ingredients keeps the locations you explicitly chose.
**Add another batch** appends to an unfinished draft instead of replacing it.
Review each draft's location before choosing **Add to pantry**. The open location
tab supplies an explicit destination; in All, familiar names may receive an
editable suggestion. Unknown names can stay Unsorted. Amounts and dates remain
optional. A plain name already available in the chosen location is kept once,
without changing its amount or date. Adding the same ingredient to another
location creates a separate batch, with an explanation in the draft. Measured
or ambiguous entries still open a review preview, as do names
that match only finished or past-date batches. Existing batches remain separate;
adding an ingredient does not move, merge, or replenish them.

Use a batch's location control to move the **whole batch**, preserving its ID,
name, amount, and entered date. To keep part of an ingredient in another place,
record separate batches explicitly. **Spice rack** also offers a starter checklist
under **Stock your spice rack**, collapsed when you already have saved pantry items:
select what you have, then choose **Add selected spices**. Saved spices with a
nonzero or unknown amount in any location are marked as owned and cannot be added
again from the checklist, including batches past their entered date. They show
their locations, any past-date reminder, and a move action. Unchecking a checklist entry does not
remove saved stock; no spice is assumed to be available until you add it.

Location buttons on desktop and the **Location** selector on mobile show the
number of available ingredients, excluding finished and past-date batches. The
ingredient heading uses the selected location; search shows the matching count
out of that location’s available ingredients. A separate note links to saved
finished or past-date batches. **Dates in …** offers **Use soon** and **Past entered
date** shortcuts for the chosen location. Their counts are saved batches across
that location, independent of search; they open the matching filter in **Manage
amounts, dates and batches**. They do not change stock or select ingredients.

Each everyday row has ingredient selection and **Details**. Details opens a
compact dialog containing every saved batch of that ingredient, across all
locations, in saved order. Each card shows its location, physical amount and
entered date, including finished or past-date status. **Move**, **Use some**,
**Mark finished**, and **Edit details** open the existing confirmation flows for
that particular batch. Use some requires a known positive amount; use Edit
details to enter an amount when it is unknown. Mark finished keeps the batch
with zero stock. A confirmed change or Cancel returns to Details, with the batch
in focus; the latest guarded batch-edit Undo is available there. Opening Details
or confirming unchanged values never writes stock. **Manage batches** opens the
full batch tools for the ingredient; those tools also retain removal and
reservation details. **Close** returns to ingredient picking.

If a change cannot be applied, its inputs stay editable so you can resolve the
pending kitchen changes and try again. An unsuccessful removal or Undo keeps its
original recovery action.

Pick foods you would like to use, then choose **Find dinners**. The mobile
action stays compact above navigation. **Clear selection** sits beside your picks.
Each dinner option uses at least one picked food; the picks can lead to different
meals, so chicken breast, potatoes, pasta, and mushrooms can offer a chicken tray bake
and mushroom pasta. A recipe does not need every pick. Salt, black pepper, water,
and basic cooking oils alone do not count as a picked food match. Saved exclusions
still apply, and the shortlist works without an AI model.

Recipes show **Uses your picks**, **Also have**, **Missing**, and **Also saved in freezer**
where applicable. Other saved ingredients support a recipe but do not pull in
unrelated options. These labels describe ingredient names, separately from the
measured coverage summary and expandable **Shopping needs**. Choose the dinner
day and portions above the cards; the estimates update without losing your picks.
Source quantities are the default. A recipe with unknown yield stays at one
recipe batch rather than inventing a serving conversion.

Mains and ingredient dislikes are considered first. Next come confirmed use of
food whose entered date is today through three days ahead, fewer unresolved food
ingredients, fewer uncertain food amounts, more picked foods, and measured coverage.
Partial, unknown, and incompatible amounts count as unresolved rather than free
ingredients. Unknown amounts still allow name matches but earn no confirmed
coverage or use-soon credit. A supported reason explains useful matches, such as
using mushrooms due tomorrow. Three cards appear initially; **Show more dinners**
reveals more options.

Estimates reserve stock for other saved dinners in the selected week and leave
out the dinner being replaced. Choosing a dinner saves the quantities shown in
its preview, including applicable personal amounts. If relevant inputs change
while replacement confirmation is open, the preview refreshes before acceptance.
Comparing cards, changing the day or portions, and opening shopping details do not
write kitchen state or call an AI model.

When you have at least two matching dinners, choose **Compare dinners** on
a card. Pick the other recipe under **Compare with** if there are more than two.
Change the dinner date or portions to see **Extra to buy** for each option.
For example, if another dinner needs 200 g of your 300 g of rice, a 150 g
pilaf adds 50 g to Shopping. A dinner without rice adds 0 g of rice.

[See the dinner comparison](images/pantry-compare-options.png)

Use **Close** or Escape to return to the card without saving. Choose one meal
to save it. On an occupied day, the button names the replacement. Locked and
cooked dinners stay in place. If another editor saves first, review the updated
options before choosing again.

Your picks appear as removable chips above the pantry list and on the results
screen. Picks survive location changes and search, and each chip removes only that
pick. Removing a result chip updates options in place; removing the last returns
to Pantry. An unavailable pick is identified and can be removed while remaining
valid picks continue to work. If no option uses a picked food, choose other
ingredients or browse recipes without changing saved pantry stock. Back and
Forward restore the picks for the corresponding search. Picks last while the app
is open; the pantry itself persists after reload. Finished and past-date batches
remain saved but are not offered for tonight's ingredient selection. Freezer
ingredients stay visible for deliberate selection. Frozen batches count in this
deterministic dinner shortlist and its ranking only when that ingredient
is selected; the results identify selected freezer ingredients so you can plan
their preparation. This opt-in follows the ingredient identity, including matching
batches in other locations. Clearing the selection removes the opt-in.

Location controls and the freezer discovery rule do not reduce physical on-hand totals,
shopping coverage, reservations, or cooking deductions. Those retain the full
pantry and their existing quantity/date checks. Other saved dinners reserve from
the full pantry before unselected freezer stock is excluded from ranking. Card
shopping estimates use the full remaining pantry, with frozen coverage identified
so you can check preparation. A low shopping estimate does not mean frozen food
is ready to cook. Chef's AI pantry context and behavior retain the existing rules.

Open **Manage amounts, dates and batches** for stocktake, reservations, filters
and individual batch edits. Here **All items** starts with compact ingredient
groups using the existing canonical identity. Each summary shows the batch count and physical
**On hand** totals in compatible units, plus a separate count of batches with
unknown amounts. Past-dated stock still counts as physically on hand; unknown
amounts are neither zero nor unlimited. Grouping never merges batch IDs, names,
amounts, or entered dates.

Use **Show batches** / **Hide batches** for one group, or **Show all batches** /
**Hide all batches** for the groups in the current view. Review filters other
than All items and nonblank searches automatically open matching groups. A batch
focused from Chef or an addition opens its group too; manual hiding remains
available. Expanded groups retain every batch's fields, actions, and planning
details. Hiding and reopening that group, or using Hide/Show all, retains an
invalid inline draft and its error—even if an earlier edit left the batch pinned
in view but no longer matching the filter. The invalid draft is not saved;
valid inline edits still commit on blur. This retention applies to disclosure
in the same view, not draft recovery across search/filter changes or leaving
Pantry.

Expanded **Amount on hand**, **Reserved for selected week**, and **Available
today after reservations** totals retain their existing meanings. Reservations
are virtual estimates for saved, uncooked dinners, including locked dinners,
using the full pantry before search or filters. Available today excludes those
reservations and past-dated stock; each dinner also checks its own date. Totals
combine only compatible units and include all batches of the ingredient, even
when search or filters hide some rows, with unknown amounts counted separately.

Under **Reservation week**, use **Previous week**, **Current week**, and **Next
week** to change the shared selected week for reservations and unit-review
reasons. Show a group's batches, then expand a batch's **Reserved for … dinners**
details to see each allocated dinner's title, date, and amount from that batch.
**Review dinner** opens that saved dinner in Chef. Week navigation and opening
review do not change physical pantry stock or saved meals.

**Unknown amounts** shows blank or unparseable amounts across all dates, including
batches with no entered date. **Finished batches** shows only parsed zero amounts,
such as `0`, `0 g`, or `0 cans`, also regardless of date; unknown notes are not
finished stock. All batches remain in **All items**. **Use soon**, **Past entered
date**, and **No date entered** exclude known zero amounts but can include
unknown amounts. When finished batches exist, the optional **Review finished
batches** shortcut clears search and opens that filter. It does not start the
stocktake or automatically delete anything; removal remains an explicit action.

In Pantry's **Keep your pantry accurate** summary, **Review pantry** starts a
guided stocktake of the **full pantry**, including batches hidden by search or
filters. Its count is batches, not reasons. This pass includes:

- An entered planning date before today, unless the amount is known zero.
- Incompatible units affecting an actually uncovered, quantified requirement
  for a saved, uncooked dinner in the selected week, including locked dinners.
  The check uses the shared full-pantry, sequential allocation and each dinner's
  effective amounts and date eligibility. A difference in units is not an issue
  if compatible stock already covers the requirement; a shortage alone is not
  a unit mismatch. The reason names the dinner, date, and required unit without
  inventing a package-content or mass/volume conversion.

Unknown amounts alone do not appear as accuracy chores. Use the optional
**Add amounts for better shopping estimates** action to work through those
batches. A batch with both unknown amount and a past-date or unit issue stays in
**Review pantry**; after its attention issue is corrected, it can move to the
optional amount category. Quantities remain optional, and unknown amounts never
claim measured shopping coverage.

A missing date alone is not an issue, and known-zero batches are excluded from
these passes. Past-date reasons remain even if dinners are fully covered. This
is a stock-record review, not a food-safety assessment.

The pass opens one batch at a time in the existing guarded editor: **Correct
batch**, **Record usage**, or **Mark finished**. **Skip batch** discards the
unconfirmed draft and advances without writing; **Cancel** discards it and ends
the pass without writing. Neither reverses changes already confirmed. **Review
next** / **Finish review** appears only after the confirmed result is visible as
applied; follow the kitchen save indicator for persistence/sync status.

The pass keeps its starting batch IDs and order, while reasons stay current.
Advancing skips future tasks that have resolved or been removed, does not
revisit skipped batches, and does not append newly problematic batches. Finishing
reports the current full-pantry count for the chosen pass category, including
skipped, unresolved, or newly arising issues. Focus returns to the action that
started the pass if it remains available, or to the pantry heading. Start
another pass for those. The pass is in memory only; leaving Pantry or reloading
loses its progress, not already applied stock changes.

Paste ingredients separated by new lines, commas, or semicolons. Amounts are
optional: `rice: 300 g`, `300 g rice`, and `rice 300 g` are supported. Plain-name
lists save directly and keep already available ingredients once. Measured or
ambiguous entries, explicit additional batches, and names that match only
finished or past-date batches open an editable preview with optional per-batch
dates. Ambiguous text, such as `1–2 cups rice`
or `1 (400 g) can tomatoes`, is kept for review rather than assigned a guessed
amount. Recognized comma preparation descriptions stay with their ingredient.
For example, paste `1 bell pepper` and `150 g canned tuna, drained` on separate
lines. Check that the tuna weight is the amount after draining. A can count
alone cannot establish that weight.

The preview identifies repeated ingredients and matching existing batches.
**Confirm new batch** / **Confirm new batches** keeps every row separate; it
never overwrites existing stock or combines dates or locations. Each preview row
has an editable location; existing matches show their saved locations. Changing
or canceling a preview does not change saved pantry stock. **Correct existing batch**
closes the preview and focuses that saved batch in Pantry without adding stock
or applying the preview's values. **Add another batch** starts a new entry.
Each explicit **View added batches** action clears search, selects All items,
reopens the added groups, and scrolls to and focuses the first remaining added
batch's amount field. It works again after manually hiding the group or searching,
even when the target batch ID has not changed; revealing does not add stock.
Chef's pantry chips also open batch review rather than removing stock.

Inline **Amount on hand** and **Use by** changes apply when you move focus out of
the field (blur), not on every keystroke. Enter also commits amount edits and
date edits where the native date control supports it; moving focus is the
cross-device date commit path. Escape restores the current saved value. Invalid
drafts stay beside the field without blocking other valid edits. An incomplete
or invalid native date is not saved as a blank date. If the batch changed while
you were editing, restore its current value before retrying; stale edits cannot
overwrite it. Free-text notes such as `to taste` remain valid, unknown amounts.
Dates are optional, inclusive planning dates; explicitly clear a date when it is
unknown.

**Edit batch** offers three explicit actions:

- **Correct batch** changes its name/form, physical amount, or entered date while
  retaining its ID. Naming a batch `cooked rice` corrects the record; it does not
  cook food or convert its quantity.
- **Record usage** subtracts a known, positive amount in compatible units, up to
  the physical amount on hand. Reservations are recalculated, not subtracted
  twice, and no dinner is marked cooked. Correct an unknown amount first, or
  mark the batch finished.
- **Mark finished** sets the amount to zero and keeps the batch and date in
  **All items** and **Finished batches**. Already-zero amounts keep their exact
  text, such as `0 kg`, without replacing an earlier edit undo. It does not
  remove the batch or create a journal entry.

Check **Weekly Shopping** before confirming. With planned dinners in the
selected week, the preview shows the change in what you need to buy and
lists the affected dinners by date. Earlier dinners reserve stock first.
For example, when two dinners need 200 g each and you correct 500 g of rice
to 300 g, the later dinner runs short by 100 g. **Cancel** keeps the week as is.

[See the later dinner and the Shopping change](images/pantry-batch-impact.png)

If someone changes the same batch, **Review my correction** keeps the fields
you edited and refreshes the others. Check the revised preview before saving.
**Load current batch** discards your draft. Use it if the batch was renamed.
An editor cannot recreate a removed batch.

After an applied correction, usage subtraction, or Mark finished, **Undo last
batch edit** restores just that batch's exact previous name, amount text, and
date and location, retaining its ID. This includes edits confirmed during **Review pantry**;
there is no undo for an entire pass. Only the latest applied batch-editor change
is kept; another replaces it, but unchanged corrections do not. The undo record
is in memory only, until you leave Pantry (including
**Review dinner**), reload, or choose **Dismiss edit undo**. It does not cover
inline amount/date edits. Undo refuses if the batch is removed or no longer
exactly matches the after-change snapshot—even equivalent amount text such as
`400 g` versus `0.4 kg` does not match. Meals, cooking deductions, purchase
receipts, shopping checks/cycles, and other batches stay untouched. Edits and
successful undo follow the normal kitchen save indicator; only the undo record
is transient, not the stock change. In the full Manage view, Undo or dismissal
returns keyboard focus to that batch's **Edit batch** button, or **Your pantry**
if the batch is hidden or removed. In compact Details, focus returns to the
selected batch's heading, or the ingredient heading if that batch is no longer
shown.

**Remove** has a separate **Undo** recovery bar above the page content. Removing
unlocked dinners (including **Clear unlocked**) uses that same bar, available
until dismissed or the page is reloaded. Earlier removals remain available.
Removal Undo preserves later edits and never replaces a dinner subsequently
added to the same date.

See [Pantry semantics](pantry-semantics.md) for the stages 1–3 baseline from
merged PR12 (`54ee59f`) and the first compact-browser and guided-stocktake
milestone. Its behavioral acceptance criteria and test map complement the
execution results recorded in PR checks and test artifacts.
The fixed location field adds no package-content model or inventory journal.
Richer package metadata, barcodes, custom locations, and a full
inventory journal remain deferred to later stages; the single in-memory edit
undo is not that journal.

Chef’s instant dinner picks favor eligible reviewed main dishes. If the Chef
API is unavailable, local picks remain available with **Retry Chef**; saved
exclusions and the failed request’s dietary and ingredient restrictions still apply.

Recipe search ignores case, accents, and punctuation. Every search word must
appear in the title or ingredient names. Exact names lead, then pantry coverage
and alphabetical ties. **Show more** reveals another 24 cards. Pantry-name
coverage now uses exact canonical ingredient identity, without the search
layer's accent folding: searching `creme fraiche` can find `crème fraîche`, but
those spellings do not establish an inventory match. Existing ingredient aliases
are unchanged. Name matches never establish enough quantity to cook the meal.

Fresh installations start with an empty pantry. Known positive amounts can cover
requirements only in compatible units. Blank or note-only amounts are unknown:
they can match an ingredient name when date-eligible, but cannot reduce measured
shopping needs or be deducted. Known zero stock and stock past its optional
entered **Use by** date do not count as available. The entered date is inclusive
and is not a judgment that food is safe or unsafe; no date means unknown, not fresh.
Past-dated stock stays excluded for unfinished historical dinners. Cooking
deductions use the actual cooking date, including when a dinner is cooked early.
On **Plan**, **Fill empty days** previews dinners for upcoming empty dates.
Review the dates, portions or batches, pantry shortages, amounts that need checking,
and changes to the weekly shopping list. **Apply dinners** saves the displayed
dinners together. **Cancel** closes the preview. If the kitchen or catalog changes,
use **Review again** to see the current choices. Saved dinners keep their measured
pantry reservations.

**Prefer reviewed mains** is on by default. Eligible reviewed mains lead, then unreviewed recipes
if mains run out; known sides, components and desserts stay out. Turn it off to
use the wider collection. Within that dinner group, stock due within three days
leads, then meals using remaining measured stock. Each fill makes a
fresh weighted random draw within the available group, favoring quantity
coverage and ingredient reuse without always choosing the same dinners. Each
suggestion explains its review status, pantry coverage and remaining shopping needs.
Past days remain manually editable; locked, cooked and saved dinners stay intact.

Use **Cook for** when the source provides an explicit serving count. Unknown
yields use **Recipe batches**, in quarter-batch steps. In Plan, enter a new
amount to review the weekly list and any dinner whose shortage changes.
For example, making less rice on Thursday can leave enough for Friday.
Choose **Save portions** to apply the change. **Cancel** or Escape returns
to the original amount. If another edit changes the week, review the updated
amounts before saving. When offline, choose **Save offline** to queue the
change in this browser until it reconnects.

[See how changing servings affects Friday](images/plan-portions.png)

**Adjust amounts** corrects a particular dinner without rewriting the source.
Entered ingredient overrides are final amounts, applied after scaling.
Locking and copying are under **More options**.

Shopping counts each planned dinner and combines compatible quantities. Unknown
pantry amounts never count as sufficient stock. Missing measures, ranges, and
incompatible units stay marked for review, with explanations in shopping
calculations and dinner readiness. Cups use 240 ml, tablespoons 15 ml, and
teaspoons 5 ml; volume is never assumed to equal mass. `2 cans` is a known can
count, not a weight or volume; jars, packets, bottles, and generic pieces are
not interchangeable. No package contents are inferred.

When you choose an imported recipe, planning can recover a unit stored with
the ingredient name, such as `lbs collard greens`. It also recognizes agreeing
measures such as `½ cup (120 ml / 4 fl oz)`. If the source mixes volume and
weight, Shopping shows the source amounts for review. Already saved dinners
keep their captured amounts. Use **Adjust amounts** to correct one.

Ingredient matching recognizes reviewed descriptions such as `any small pasta`,
`medium zucchini, grated`, and `cheese, grated` as their plain pantry ingredients.
Either `Parmesan` or `Parmesan cheese` counts toward the same dinner requirement.
Generic cheese and vegan Parmesan stay separate.
Only specific produce sizes and cutting descriptions are normalized; alternatives,
preservation, heat treatment and different food products keep separate identities.
The attributed source text stays unchanged. Matching also keeps cooked and
uncooked stock separate. For example,
`cooked rice` matches `rice, cooked`, while `uncooked rice` and `dry rice` match
ordinary `rice`. This uncooked default applies to an explicit set of grain,
pasta and pulse staples; dried herbs, fruit, mushrooms and canned foods retain
their own identities. No cooked-to-dry weight or volume ratio is assumed.
Shopping flags a preparation mismatch for review instead of subtracting the
wrong stock. Enter leftovers as `cooked rice: 300 g`, for example.

Checking a shopping item moves it to **Bought**. With a keyboard, press Space to
check an item and move to the next checkbox. After the last check, focus moves to
**Bought**. **Undo** beside the checked ingredient returns it to
the list while that check is still current and awaiting purchase review.
Next to **Add bought items to pantry**,
the count shows how many bought items in this view are ready to put away. In the
review, **On weekly list** shows the original amount while you edit **Amount bought**.
Measured amounts start with the list quantity. When the list amount is unknown,
the field starts blank. Open **Batch details** to change the suggested location
or enter a **Use by** date. **Skip item** leaves that row for later. **Cancel**
discards the review. Stock changes when you choose **Confirm pantry additions**.
If confirmation cannot be applied, the review stays open with its amounts, dates,
locations, skipped items and batch identities intact for another attempt.
Leave unknown dates blank;
dates are not copied from existing stock. Invalid dates or amounts block
confirmation; zero is not a purchased amount, while blank or note-only amounts
remain unknown. A valid past date is accepted with a warning and excludes the
new batch from availability. Each purchase adds separate batches, preserving
existing quantities, dates, and cooked/uncooked identities. Its receipt retains
the purchased batch snapshot, including any entered date and location.

In **For this dinner**, Copy and Print include the unchecked rows in that view.
**Add bought items to pantry** opens a review of the visible bought rows eligible
for addition. After confirmation you stay on the same list and see what went
into Pantry. For several items, expand the confirmation to see each amount.
For example, if the week needs 300 g of rice and you buy 150 g, the list shows
the remaining 150 g. Use **Back to dinner** to return to that meal or **Whole week**
to review purchases across all dinners, uncheck all items, or undo a pantry
addition from its receipt.

In a shared kitchen, **Purchase pending** means this device is still waiting for
confirmation. If the connection drops, reconnect and choose **Retry save**.
This checks the original purchase, so leave the item checked and avoid adding
it again. If the receipt has arrived but the latest count is unavailable,
choose **Check again**.

After a retry, **Purchase confirmed** shows the amount bought and the current
total when units are compatible. **Review pantry count** means the recorded
stock changed after the purchase. For example, buying 100 g of rice with 200 g
on hand gives 300 g. If another member corrects the new batch to 60 g,
**Review count** shows the original 100 g purchase and the current 260 g total.
Closing the review keeps that total. Use Pantry to inspect individual batches.

If you buy rice, confirm it in Pantry, and cook it all, saving another dinner
that needs rice puts the new shortage in **To buy**. This also applies when you
choose **Apply dinners** in Fill empty days or apply a dinner suggestion in Plan
Chat. Copy and Print include the rice on your next shopping list.

For a bought item still on the shopping list whose current cycle was already
added to Pantry, **Need to buy again** returns it to To buy, while **Record another
purchase** keeps it bought under a new cycle. Neither action adds stock: review
the new purchase through **Add bought items to pantry** and confirm it. Unchecking
and checking again also starts a new purchase cycle. Earlier receipts, batches,
and unrelated pending purchases stay intact. Cycle IDs persist in the kitchen
and backups; retried confirmations and stale repeat actions cannot apply the
same cycle twice.

**Pantry additions** shows the selected week's purchase receipts and offers
**Undo pantry additions** only when all of a receipt's batches still match.
Matching requires the same batch ID, exact name, date and location, and either the same
amount text or an equivalent parsed quantity, such as `1 kg` and `1000 g`.
Unknown notes must match exactly. Actual quantity, name, date or location changes, removal,
and outstanding consumption block the whole receipt's undo. Cooking followed by
**Undo cooked** can restore an equivalent quantity and make purchase undo
available again. This is guarded purchase history, not a full inventory journal.

On a Shopping row, choose **Review** for the dinner date you want. The dialog
opens that ingredient’s original recipe line and its amount for this dinner.
Changes update the list as you type. Clearing a dinner override restores the
baseline. **All dinner amounts** opens the yield and other ingredients.
**Back to shopping** returns to the updated grocery row. When that ingredient
is fully covered, focus moves to the next visible row or the list heading.

Completing a
dinner can deduct confirmed stock; **Undo cooked** restores that deduction.
Saved meals retain independent recipe snapshots, so catalog updates do not
silently rewrite existing dinners or historical quantities.

On an uncooked dinner, choose **Compare with catalog** beside **Recipe details**.
The comparison shows changes in ingredients, yield, methods and directions,
with original source credits. Check **Weekly Shopping** for the effect after
pantry stock and other dinners. A recipe can use more rice without changing
the shopping list when you already have enough. **Keep saved recipe** returns
to the dinner without changing the kitchen. Open **Recipe details** to see
the directions you saved.

For another day, open the recipe title in **Plan** and select **View saved
dinner**. To switch versions, choose **Review replacement**. Check the
portion count, recipe yield, new amounts and weekly shopping before you
select **Replace recipe**. The saved servings (or batches) carry over when
both versions use that unit. When the unit changes, the review starts with
one batch of the updated recipe.

The new dinner uses the catalog quantities. Dinner overrides and captured
personal amounts drop out, and you may need to choose how to use citrus or
chickpeas again. Your separate personal defaults stay saved. Pantry stock
and other dinners stay unchanged.

A locked dinner needs to be unlocked in Plan. If you started cooking, use
**Resume cooking** to return to your saved method. A changed kitchen or
catalog requires a fresh comparison. If confirmation is interrupted,
**Retry save** checks the same update.

[Compare a stocked dinner](images/recipe-comparison.png) · [Review changed dinner amounts](images/recipe-replacement.png) · Synthetic examples

Cooking mode shows the same final amounts and overrides as the dinner details.
The eight Everyday originals use portion-aware directions, including in saved
dinners and resumed cooks that contain the previous bundled method. Imported
recipes keep their attributed directions. A resumed cook keeps its current
step and timer deadlines.
On the cooked dinner or in its recipe details, **Start cooking again** opens an
independent session using original recipe quantities. **Finish session** leaves the saved dinner,
shopping, and pantry unchanged. Choose **Cook again** from Recipes to plan a new
dinner with current personal amounts instead.

Ingredients start collapsed and expand into the main cooking panel. That panel
is the single scrolling area; the header and step controls stay visible, and
changing steps returns to the top. Background page scrolling is locked while
a dialog is open.
The compact timer bar remains visible while the main cooking panel scrolls.
**Set timer** opens minutes, seconds, presets (1, 5, 10, 15 minutes) and sound
settings. Running timers show Pause; paused timers show Resume and Reset.
**Change timer** opens setup, and choosing another duration requires confirming
**Replace timer** before an active timer is replaced. Custom timers accept 1 second to 24 hours and use a saved deadline, so time does
not depend on background interval ticks. Single explicit source-step durations
offer shortcuts; ranges and ambiguous durations require a custom timer. Sound is
optional and requires browser audio support. Timer completion never marks dinner
cooked. **Exit cooking** saves your place. The resume banner shows your dish and
step, including after you reopen the app. A finished timer appears first,
followed in priority by the next timer due, then a paused timer. Open **Timers**
to see all running, paused and finished timers when there is more than one.
**Resume cooking** returns to the same instruction. **Discard** asks you to
confirm before clearing the saved session and its timers. Starting another dinner asks before
replacing progress. Changed meal identities or quantities require reopening the
current dinner before completion and pantry deduction.

Dialogs support Escape to close, keep Tab focus inside, and return focus to the
opening control when it is still available. Exiting cooking preserves the timer.

## How Chef works

Chef searches the full approved database catalog, not the on-screen shortlist or
recipe text submitted by a client. Ingredient-text allergy exclusions run before
ranking and before recipes reach the model. Retrieval combines field-weighted BM25 keyword search and precomputed semantic
embeddings through Reciprocal Rank Fusion. Exact recipe names and existing
relevance gates take precedence; pantry stock cannot admit unrelated recipes.
A partial index keeps meaning-based search for current vectors while missing
recipes use keywords. Rice noodles remain a separate search phrase from rice;
search aliases never change ingredient identity or stock amounts.

For dinner discovery, the model receives each selected recipe's complete ingredients and directions
once, in an ordered evidence list (`I1…` for ingredients with quantities, `S1…`
for cooking steps), and returns a small, validated JSON response. Titles,
servings, reviewed metadata, pantry information and user preferences remain in
the input. The server supplies canonical recipe IDs,
citations, and pantry lists. Proposed substitutions appear separately from
source facts and unchanged original directions.

With a saved-kitchen dinner/cooking context, Chef uses the saved pantry rather
than client-supplied quantities. Its pantry projection contains eligible physical
amounts before reservations, including raw unknown-amount notes, not a balance
that is free for every dinner. Server-calculated readiness establishes measured
coverage and retains shopping/review explanations:

- **Planning** checks the later of today and the target dinner date, after other
  uncooked dinners in the target week reserve stock. The dinner being previewed
  or an eligible unlocked planned slot being replaced does not reserve twice.
- **Cook now** checks physical stock eligible today, without virtual reservations
  for other dinners—even when cooking a future dinner early or in another week.
  The saved dinner date, portions, final overrides, and version checks are not
  rewritten. Asking Chef does not deduct stock; reviewed cooking completion is
  still separate and deductions remain optional.

Chef accepts up to 500 pantry entries and 200-character ingredient names, with
amount notes up to 160 characters. Oversized inputs are rejected rather than
silently truncating the pantry. Names, package counts, or uncertain amounts
cannot stand in for measured coverage.

The fixed 25-step regression fixture uses **5,339 bytes instead of 7,627 bytes**
for its serialized JSON context, a **30.0% reduction** with all evidence,
reviewed metadata and preferences retained. This measures input size, not tokens
or response speed; local-model timing checks remain separate from deterministic
tests.

Source facts use request-local ingredient/step evidence IDs; the server copies
their original text rather than accepting model-written factual claims. Recipe
citations remain server-owned. Unsupported requests can return `no_match` without
calling a generation provider. Empty catalogs and unsatisfied constraints have
separate outcomes. Pantry coverage cannot turn an unrelated query into a match.
Canceling or superseding a request prevents its late response from appearing;
changing the pantry, profile or current date hides results from the old context
and cancels any pending request. Returning to the app refreshes the current date
so stock that has passed its entered use-by date is excluded from new requests.

Pinned questions combine keyword and semantic step rankings. Up to six core
steps are expanded to adjacent directions; the active cooking step and explicit
step numbers take priority. Short recipes use their complete source without a
query-embedding call. Missing or stale step vectors use wording and cooking cues.
The supplied evidence has a 16,000-character budget shared across recipes. Whole
source steps keep their original IDs and wording; omitted text remains explicitly
partial, with the complete recipe still accessible.

After generation, deterministic checks compare explicit time, temperature,
gas-mark, and common nutrition measurements in the factual answer with cited
excerpts and reviewed total-time metadata.
Recommendation reasons are checked against the supplied evidence for their own
recipe. A step duration cannot become total recipe time, and curator time
estimates must stay labeled. An unverified answer is withheld while the original
source remains available; `answerValidation.reason` records the failed check.
Requested advisory changes remain separate from factual source claims. These
numeric checks remain independent of the semantic verification pass.

Free-form recipe answers and requested adaptations receive one additional local
Ollama verification call for their displayed model answer, recommendation
reasons, and generated warnings. Generated warnings also receive the numeric
source checks; server-owned notices remain separate. Recipe discovery uses model-selected recipe IDs and exact source
excerpts, with app-owned introductions, match explanations and stock facts. Clarification and unsupported statuses use fixed
messages and server-owned match explanations, so those labels cannot bypass
checks and expose arbitrary model prose. Model-written discovery prose is discarded rather than presented as verified
recipe or pantry facts.

The verifier checks factual entailment against selected excerpts, original title
and yield, reviewed metadata, server-calculated readiness, effective requirement
checks, and resolved planning amounts. The selected recipe, cooking step and
quantity basis provide authoritative scope. The user question stays in generation
context; answer relevance is evaluated separately in journey checks. Every displayed model-generated
claim receives a verdict, and factual references must belong to the supplied
material and correct recipe. Generic nonfactual discovery prose may have no
support refs; factual questions still require positive source support. The
verifier cannot rewrite an answer or turn kitchen facts into original quotes.

Verification uses the selected Ollama generation model, or `OLLAMA_CHAT_MODEL`
when generation uses OpenAI. It always uses a loopback Ollama endpoint and never
adds a paid verification call. The check has a 30-second timeout for multi-recipe
answers and no automatic repair attempt. Rejected or unavailable checks withhold
the answer, retain source access and offer **Retry answer** or **Retry step
answer**. **Answer evidence checked** describes a model-assisted review, not a
guarantee of correctness. Canonical messages, discovery explanations and calculated dinner amounts skip
verification. Whole-recipe timing requires explicit recipe-level wording or a
reviewed total; an ambiguous “it takes” or component being “ready in” establishes
only a step duration. Missing totals receive a direct source-based refusal.
Requests cancel provider work when superseded; source permissions, recipe hashes,
reviewed details and kitchen revisions are rechecked before results return.

Requests such as **no pasta**, **without tomatoes**, **avoid eggs**, and **don't
use onions** filter ingredients before ranking or generation. Comma-separated
lists and `and`/`or` lists are supported. Excluded words are removed from the
positive retrieval query. These are request-specific rules; saved preferences
are unchanged. This parser handles explicit English clauses rather than general
conversational reasoning.
**Meatless** and **meat-free** are treated as vegetarian requests. **Dairy free**
and **dairy-free** use the dairy ingredient-family exclusion, with a visible
**Diet not verified: dairy free** notice. Named requests such as **Make Cheese
Pasta dairy-free** remain advisory adaptations and retain saved exclusions.

Explicit appliance exclusions, such as **dinner without an oven**, **no oven
dinner**, and **I don't have an oven**, filter reviewed equipment requirements
before ranking or generation. Recipes without a reviewed equipment list are
left out of these requests, with an explanation. Mixed requests such as **rice
without eggs or an oven** keep food and equipment exclusions separate. Appliance
exclusions remain hard requirements for named recipes too. Saved preferences,
source recipes and embeddings are unchanged.

Broad meal requests prefer reviewed main dinners, then recipes with unknown
roles, then reviewed sides/components/desserts. Specific searches keep their
relevance ranking and exact-title priority.

**Make Baked Ziti vegan** is an advisory adaptation of the named source;
**find a vegan dinner** filters source recipes instead. A named adaptation never
relaxes a saved diet or allergy exclusion. Original ingredients and directions
stay intact, with an explicit warning that the source has not become verified
for the adaptation target.

Exact title requests and explicit positive questions such as
`For Zucchini Pasta Bake, can I use olive oil instead of butter?`
stay focused on that dish. This is deliberately narrow, not a general intent
parser. Explicit substitution/change wording enables adaptations; ordinary
recommendations cannot generate unsolicited changes.

The public search endpoint and Chef share final shortlist selection. Exact named
recipes return one source record. Other targeted searches return at most three;
additional recommendations must cover all normalized query terms. Lexical
admission requires at least two-thirds query-term coverage as well as the
existing lexical score threshold, so sharing only **beef** cannot admit a dish
for **Beef Wellington**. Ordinary plurals and a small set of search aliases
normalize for retrieval only. Semantic admission retains its existing threshold.
Specific searches prioritize complete query coverage and relevance ahead of
pantry usefulness; broad browsing retains reviewed dinner roles and pantry
ordering. Fewer than three results is valid.

Shortlist cards show a server-supplied **Why this match** line, separate from
Chef's generated advice. It distinguishes named recipes, complete or partial
search-word matches, semantic matches, reviewed main dinners and pantry-name
matches. The same explanation remains available during provider fallback;
pantry-name matches do not establish quantities or dietary suitability. Search
responses expose these strings in `matchReasonsByRecipeId`, and Chef
recommendations include `matchReason`. Neither field is generated by a model.

- Missing embeddings or an unavailable Ollama service use lexical/pantry search.
- Failed, invalid, or incomplete generation produces explicitly labeled
  **Catalog suggestions**.
- Chef and the full Recipes tab report unavailable catalog storage explicitly.
  The older `/api/recipes` adapter can use a live-source fallback during setup;
  that does not populate the full catalog automatically.

Search uses `search_document:` and `search_query:` embedding prefixes with the
versioned `recipe-search-v2` profile. Old/stale vectors are not mixed with current
ones, and oversized embedding input is rejected rather than truncated. Responses
include retrieval, generation, and total timings.

With the app running, refresh missing/outdated vectors without fetching source
pages, rewriting recipes, or changing kitchen data:

```bash
pnpm recipes:embed
```

Current vectors are skipped. Retry the same command if some embeddings fail.

## Collect recipes (Python 3.10+)

The Scrapling collector is a manually run, text-only importer for **English
Wikibooks Cookbook**. It does not discover links, schedule crawling, collect
images, or automatically approve recipes.

### Setup

```bash
python3 -m venv .venv-recipes
.venv-recipes/bin/python -m pip install -r tools/recipes/requirements.txt
```

Use a newer Python executable if the system version is older than 3.10. Keep
the local app running and apply its database migrations before importing.

### Collect and review

Put **1–20 HTTPS Wikibooks Cookbook URLs** in `links.txt`, one per line, or use
the supplied example:

```bash
pnpm recipes:collect -- tools/recipes/links.example.txt
```

The terminal displays source links, ingredients, amounts, ordered directions,
servings, and warnings. Choose **a** to approve, **s** to skip, or **q** to quit.
Missing ingredients or ordered directions block approval. Unclear quantities
are preserved, not invented. Unsupported alternative-method pages and pages
carrying notices are left for manual review.

Requests are sequential, at least two seconds apart, respect robots rules and
longer server delays, and stop on access blocks. Redirects must remain within
the allowed source. No proxies, stealth, browser impersonation, or CAPTCHA solving
are used.

Approved recipes save through the local import endpoint and deduplicate by
canonical source URL. Edited drafts require renewed review. Failed embeddings
leave the recipe saved and usable through non-semantic search. Importing never
changes pantry or plan data.

### Resume and retry

Reports containing drafts, review decisions, and results live in ignored
`recipe-runs/`. Replace the report path below with the actual run file:

```bash
# Collect drafts without importing.
pnpm recipes:collect -- links.txt --collect-only

# Review drafts or retry approved imports without fetching pages again.
pnpm recipes:collect -- --resume recipe-runs/YOUR-RUN.json

# Retry embeddings for saved recipes in this report.
pnpm recipes:collect -- --retry-embeddings recipe-runs/YOUR-RUN.json
```

For another local app port, add `--app http://localhost:PORT`. Resume does not
retry failed page fetches: collect those URLs in a new run after resolving the
issue. New runs never overwrite existing reports. Keep reports private if they
contain personal notes.

## Data, backups, and offline use

The local Cloudflare D1 database under **`.wrangler/state/`** stores recipes,
ingredients, ordered steps, source policies, embeddings, pantry amounts, dated
meal snapshots, and shopping checks. Preserve this directory when moving the
installation. Stop local servers before copying it for a consistent full backup.

**Settings → Export backup** downloads kitchen data as JSON, not the complete
recipe catalog or embedding index. Cooking preferences (allergies, diet, equipment, dislikes, skill and budget) are
part of the kitchen and its backup. Model preferences remain browser-local.
Each tab has its own recoverable draft; conflicting saves require an explicit
choice rather than silently overwriting another tab's kitchen.

**Settings → Restore backup** accepts original exports, version 1 exports, and version 2 exports.
Version 2 includes cooking preferences. Older backups keep the current cooking
preferences and require review before restoration.
It validates the file and previews counts before replacement, preserves the
current kitchen as a recoverable draft, and uses the current revision when saving.
Replacement is blocked if the recovery copy cannot be written. Catalog data and
model preferences are not restored. **Unsaved kitchens found** lets you review
closed-tab drafts with dates, counts and differences; recovery copies a draft
without deleting another tab's work. In local mode, offline restores stay pending until saved.

In a **shared kitchen**, check the household name in Settings before exporting
or restoring. Both actions need a fresh access check. If access cannot be verified,
reconnect, choose **Retry sign-in status** and open Settings again. You must
start the export or choose the file again. Keep downloaded files private.

A shared restore keeps the current household cooking preferences, even when the
owner restores the file. Only the owner can edit them in **How you cook**.
Review the destination and revision. If another member saves first, choose
the file again and review the changes against the latest kitchen. If the
connection drops during a restore, check the saved kitchen before retrying.
To recover the previous version, open **Unsaved kitchens found**, look for
**Before restore**, and select **Recover this draft**. Check for newer changes
before choosing **Save this draft**, which replaces the shared version.

Restore previews and recovery summaries also count changed **purchase cycles**
by shopping key and **purchase receipts** by receipt ID. Each count includes
added, removed, and changed records, so history-only changes are visible even
when live pantry rows are identical. Restoring replaces shopping checks and
purchase history as well as amounts; it does not replay purchases. These records
control repeat-purchase detection and guarded purchase undo.

Kitchen `schemaVersion: 2` and the existing backup format are retained; no new
database migration is required. Batches store `id`, `name`, `measure`, optional
`useBy`, and optional `location` (`fridge`, `freezer`, `cupboard`, or `spice-rack`).
Missing location means Unsorted and is preserved when loading older kitchens or
backups. Nothing assigns locations to old data automatically. Current exports,
restore, and recovery preserve location, including purchase snapshots; a location
move appears as a pantry change in review summaries.

Older app builds that reject unknown pantry fields cannot read kitchens or backups
containing `location`; use a current build for those records. Existing backups
without location or optional purchase history remain supported by the current app.
Grouping, amount states, reservations, and stocktake reasons stay derived. Group
disclosure, selected ingredients, review-pass progress, and the single batch-editor
undo record stay in memory and are not exported in backups. No package-content
model or inventory journal is added.
See [compatibility and historical PR7 overlap](pantry-semantics.md#compatibility-and-historical-pr7-overlap)
for earlier integration notes, not a current PR-status or compatibility report.

### Reviewed recipe metadata

Apply migrations before using reviewed metadata. Reviews live in a separate,
versioned table bound to the source content hash. Stale reviews become unknown;
metadata changes do not rewrite source recipes, embeddings or saved dinners.

Three optional Wikibooks worksheets cover another 33 mains and four sides.
See [Additional reviewed dinners](additional-dinners.md) for the source lists,
the limitations recorded during review, and how to apply the metadata to
matching recipes in your catalog.

The current **v2 dinner review** covers the same 30 Wikibooks mains. Refresh the
matching sources with the current collector before applying it. The two explicit
link lists stay within the collector's 20-page limit; each recipe still requires
review in the terminal.

With the local app running and migrations applied:

```bash
pnpm recipes:collect -- tools/recipes/core-dinners.v2.part1.txt
pnpm recipes:collect -- tools/recipes/core-dinners.v2.part2.txt
pnpm recipes:curate -- validate tools/recipes/core-dinners.v2.json
pnpm recipes:curate -- preview tools/recipes/core-dinners.v2.json
pnpm recipes:curate -- import tools/recipes/core-dinners.v2.json
pnpm recipes:embed
pnpm recipes:curate -- report recipe-runs/quality-report.json
pnpm recipes:curate -- export recipe-runs/review-worksheet.json
```

Preview verifies source hashes and field provenance without writing. Repeated
imports are idempotent. Reports classify unresolved amounts and retain source
links; worksheets require explicit review before import. Use a new output path
for each report/worksheet. Worksheets support up to 1,000 entries; preview and
import split them into requests of at most 100 entries within the API body limit.
Multi-batch imports preview every batch before writing. Each batch saves
independently; if a later request fails, the error reports how many entries were
already imported. Correct the problem and rerun the same worksheet; unchanged
reviews remain idempotent. Add `--app http://localhost:PORT` for another local
preview; for `recipes:embed`, set `RECIPES_APP_URL=http://localhost:PORT` instead.
Embedding refresh updates source and step search vectors without fetching pages.
The checked-in core annotates existing catalog records. Source recipes
are collected separately; this review does not preload a fresh installation.
If preview reports a changed source hash, review the new source and its complete
metadata again. Do not force an older annotation onto changed content. Blocked
source pages stay untouched and must be reported as deferred.

All 30 reviews retain explicit source servings. The November 1, 2026 review
captured original source notes for 19 recipes without changing ingredients,
directions or servings. Twelve mains have complete source-backed totals; eight
other source time labels remain unknown because of omitted preparation or
inconsistent timing. Ten sources state no complete total. Twenty-nine mains
still have at least one amount requiring review. These include seasonings,
ranges and prepared ingredients; missing amounts are not invented.

In **Recipes**, enable **Reviewed dinners** to narrow results to reviewed mains.
Its matching count respects the selected collection, search, saved exclusions,
pantry filter and time limit before pagination. It also works in **Favorites** and **Cook again**.
Main-dish classification does not establish quantified amounts or dietary safety.

**Maximum total minutes** includes only complete, source-backed totals, never
step durations or curator estimates. Required preparation outside the directions,
such as cooking rice or thawing an ingredient, keeps the complete total unknown.
Optional serving suggestions are outside the main dish's stated time. Unknown
times remain browsable when the time filter is cleared. Chef also honors an
explicit unknown-total review: preserving an incomplete original time label
does not make that label a complete total in answers or recommendations. See the
[30-dinner review](dinner-review.md) for outcomes and outstanding gaps.

The earlier source-time reviews for Quick Risotto, Tomato Pasta, and Chickpea Omelette are in
`tools/recipes/verified-times.v1.json`, with links to the reviewed source revisions.
The source statements are retained as **Original source notes**, separate from
cooking steps. Tomato Pasta’s 20–25 minute source range uses its upper bound for
filtering. Other unknown times stay unknown.

For an existing installation, run `pnpm db:migrate` before restarting the app to
add source-note storage. After collecting and reviewing the matching source
versions with the current collector, preview and apply the timing annotations:

```bash
pnpm recipes:curate -- preview tools/recipes/verified-times.v1.json
pnpm recipes:curate -- import tools/recipes/verified-times.v1.json
```

Apply that earlier timing manifest **before** `core-dinners.v2.json` when using
both, so the refreshed Chickpea Omelette review stays current. The v2 manifest
supersedes `core-dinners.v1.json`; the older file remains a historical review.

All curation manifests are tied to their captured source hashes. A source-note
change requires a fresh metadata review; older metadata cannot silently carry
forward to a new source version. The collector displays source notes during
approval and includes them in the review hash.

The production-style preview can cache the app shell after an online visit.
Cached kitchen data and unsaved edits can survive a temporary server outage and
sync when the server returns. The service worker does not cache recipe API
responses: offline support does **not** guarantee full-catalog browsing or AI
generation. Development mode needs its server to load the page. Production builds publish an
asset manifest so Chromium and WebKit can cache the complete app shell even when
Resource Timing entries are unavailable. `pnpm test:smoke` checks actual offline
reload, timer recovery, and shopping copy/print behavior in both engines. This is
automated WebKit coverage, not physical-device or Safari-app certification.

## Configuration

See [`.env.example`](../.env.example) for the complete template and defaults.

| Setting | Purpose |
| --- | --- |
| `OLLAMA_BASE_URL` | Local provider address; defaults to `http://127.0.0.1:11434` |
| `OLLAMA_CHAT_MODEL`, `OLLAMA_EMBED_MODEL` | Server model defaults; generation uses `qwen3.5:9b`, embeddings use `nomic-embed-text` |
| `OLLAMA_EMBED_TIMEOUT_MS` | Bulk embedding-refresh timeout |
| `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `OPENAI_MODEL` | Optional server-side cloud-provider configuration |
| `CHEF_TOP_K`, `CHEF_PROVIDER_TIMEOUT_MS` | Context size (bounded to 1–8) and generation timeout |
| `CATALOG_ADMIN_TOKEN` | Catalog administrator token for non-loopback requests |

Recipe maintenance commands use `RECIPES_APP_URL` to target another running
app instead of port 3000. The collector uses its separate `--app` option.

## Development and testing

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm exec playwright install chromium webkit
pnpm test:pr
pnpm recipes:test
```

`pnpm test:unit` runs deterministic rule tests. `pnpm test:source` also runs
in-process integration tests, including SQL and hook checks. `pnpm test` runs
the source tests followed by `pnpm test:integration`, which builds a disposable
app and checks server rendering and the workers' HTTP responses.
`pnpm test:e2e` builds another isolated copy, migrates a
separate D1 database, seeds synthetic recipes, and tests desktop/mobile flows on
an ephemeral loopback port. AI providers are mocked; personal data and `.env`
files are not copied. Browser artifacts live in ignored `output/playwright/`.
Collector tests need the Python environment above. Only a direct app build needs
the production preview stopped.

For the first compact-browser/stocktake milestone, the pure
[pantry-review helper](../app/lib/pantry-review.ts) derives review tasks from
shared quantity allocation, with source regressions in
[pantry-review.test.mjs](../tests/unit/pantry-review.test.mjs). Browser regressions for
[PantryView](../app/components/PantryView.tsx) are defined in
[pantry-stocktake.spec.ts](../tests/browser/e2e/pantry-stocktake.spec.ts). See the
[behavioral acceptance criteria and test map](pantry-semantics.md#acceptance-criteria-and-validation-status)
for scope. Run the relevant checks against current changes; test definitions
alone do not establish a passing result.

Use `pnpm test:pr` for focused local browser verification. GitHub Actions
exercises the full suite on pushes, pull requests, and manual runs with `pnpm test:e2e`,
`pnpm test:hosted`, `pnpm test:hosted-dev`, `pnpm test:dev`, `pnpm test:setup`,
and `pnpm test:smoke`. CI also runs type checking, lint, service contract
checks, source and HTTP tests, and the Python collector tests.
The workflow needs no app secrets, Cloudflare account, downloaded AI models, or
personal database. Local-Ollama evaluation commands below remain separate.

See [Evaluation and release evidence](evaluation.md) for real-model commands,
held-out quality gates, result definitions, fingerprints, and limitations.

### Project layout

```text
app/components/       Screens, recipe details, weekly plan, and shopping UI
app/lib/              Retrieval, provider schemas, storage, and quantities
app/api/              Chef, recipes, kitchen, and catalog administration
db/                   Drizzle schema used for migration generation
drizzle/              Database migrations
tools/recipes/        Collection, embedding refresh, and evaluation tools
tests/unit/           Deterministic rule tests
tests/integration/    In-process and built-worker integration tests
tests/browser/        Playwright specs and configs
tests/support/        Test fixtures and helpers
public/kitchen-sw.js  Offline app-shell caching
```

The stack is React and Next.js-compatible app code served through **Vinext/Vite**,
Cloudflare's local runtime and **D1**, with **Drizzle** migrations. Scrapling runs
in an isolated Python environment. No separate vector database is required.

### Main API routes

| Route | Purpose |
| --- | --- |
| `GET /api/recipes/catalog` | Full approved catalog |
| `GET /api/recipes` | Ranked search; setup-time live-source fallback |
| `POST /api/chef` | Grounded answer or labeled catalog suggestions |
| `GET /api/kitchen`, `PUT /api/kitchen` | Revision-checked kitchen persistence |
| `POST /api/kitchen/commands` | Validated kitchen edits with durable retry receipts; see [service boundaries](service-boundaries.md#command-api-and-retries) |
| `GET /api/admin/catalog` | Catalog and embedding status |
| `POST /api/admin/catalog/demo` | Add original starters without AI or downloads |
| `POST /api/admin/catalog` | Source sync; `{"embeddingsOnly":true}` refreshes only vectors |
| `POST /api/admin/recipes/import` | Import up to 20 reviewed Wikibooks recipes |
| `GET /api/admin/recipes/metadata` | Hash-bound source review worksheet and quality summary |
| `POST /api/admin/recipes/metadata` | Preview or atomically import reviewed metadata |

## Attribution and prototype limits

See [NOTICE](../NOTICE) for the recipe fixtures and their source-specific terms.
Original app code is licensed under the [MIT License](../LICENSE). Third-party
recipe content and dependencies retain their separate licenses and terms.

Wikibooks imports preserve contributor attribution, a source/history link,
**CC BY-SA 4.0** licensing, and a normalization notice. Retain those notices when
reusing imported text; see the
[Wikibooks reuse policy](https://en.wikibooks.org/wiki/Wikibooks:Copyrights).
TheMealDB is a separate prototype-approved adapter; do not assume its content
has the same license. Recipe-content licenses are not a license for app code.

Allergy exclusions are conservative ingredient-text matching, not certification.
They cannot establish cross-contact safety or detect missing source ingredients.
Dietary labels, total cooking times, and nutrition are not guaranteed metadata.
Chef suggestions are not automatically applied to pantry stock or saved meals.

Keep the app bound to loopback. Catalog administration rejects cross-origin
browser writes and requires a token for non-loopback requests, but that is
**not authentication for the whole kitchen**. Before public use, review
application-wide access control, storage/indexing/embedding rights, image
permissions, and commercial use. Source approvals here cover the local prototype,
not a public release.

## GitHub preparation

The repository includes source code, migrations, tests, reviewed metadata and a
frozen attributed evaluation corpus. It does not include your local kitchen,
database, browser storage, private configuration, imported recipe runs or backups.
The evaluation corpus is not loaded into the app on startup.

Keep `.env.local`, `.dev.vars`, `.wrangler/`, `recipe-runs/`, `work/`, local
databases, kitchen backup exports and test artifacts out of commits. `.env.example`
contains public defaults and empty secret fields only. Sharing the repository
does not deploy the app; it remains intended for loopback use.

Before uploading, inspect `git status` and the staged file list. To repeat the
secret scan with [Gitleaks](https://github.com/gitleaks/gitleaks) installed:

```bash
gitleaks git . --log-opts=--all --redact
gitleaks git . --staged --redact
```
