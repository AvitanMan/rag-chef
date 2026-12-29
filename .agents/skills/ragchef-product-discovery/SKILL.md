---
name: ragchef-product-discovery
description: Turn household feedback or “what should we improve next?” into one testable improvement to RAG Chef’s pantry → dinner → shopping → cooking/undo flow.
---

# Choose one improvement for the next dinner

Read `README.md` and check the relevant step in `docs/guide.md`. Start with the last dinner: “What did you expect, what did you have to do instead, and what did that cost you?” Locate the first decision that went wrong: having an ingredient vs. having enough for the chosen portions; tonight’s shortage vs. the week’s shopping; or marking dinner cooked vs. opting into pantry deductions and using **Undo cooked**.

**Label the evidence before choosing a change:**

- **Household observation:** Paraphrase what the cook volunteered; keep your explanation separate. `docs/everyday-dinners.md` offers a one-week, three-dinner trial: planned/actual portions, prep-to-table time, unexpected purchases, confusing step, make again? Blank rows are not results. The eight everyday recipes have unmeasured total times; neither step timers nor source totals in `docs/dinner-review.md` are household measurements.
- **Synthetic walkthrough:** A fictional pantry can show how a mistake *could* happen, not that a household made it or how often.
- **Completed finding:** `docs/ui-improvement-plan.md` records shipped fixes, including visible shortages and dinner-focused shopping. Don’t propose a “before” finding as new work without fresh evidence.

Choose the best-supported problem with a consequence for the cook; break ties by the smallest reversible test. With no household report, pick one assumption and label it untested. Use volunteered, de-identified notes or local tallies, not personal kitchen records, backups or telemetry. Return one decision card, not a backlog or an implementation.

**Decision card — hypothetical; reuse these fields:**

- **Evidence and user outcome:** Hypothesis only: checking an unmeasured pantry ingredient before shopping could spare the cook a return trip.
- **One change:** Try a question on a paper shopping list. For Egg & Pea Fried Rice: “Enough uncooked rice for your portions? Check the bag before you shop.”
- **Baseline and metric:** Baseline unknown. For three dinners with an unmeasured pantry ingredient and a planned shop, tally dinners needing a return trip for that ingredient / eligible dinners. Compare with three comparable dinners using the paper prompt.
- **Guardrail and decision:** Also tally cases where an unchecked amount is mistaken for “enough.” Test further only if the return-trip rate falls and the prompt has zero such cases. Otherwise revise or drop it; an incomplete comparison is inconclusive.
