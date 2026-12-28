# Handoff: plan RAG Chef’s next product improvement

**Paste into a new Zed chat in this same checkout:**

> Read `docs/product-planning-handoff.md`. Use `ragchef-product-discovery` to recommend one improvement worth testing in the pantry → dinner → shopping → cooking flow. Choose the other installed skills that fit the evidence. If I haven’t supplied a household observation, give me a plan for collecting one rather than assuming a problem. Return the plan in chat; don’t implement it yet.

## Where we left off

- [RAG Chef](../README.md) helps a household choose dinner from what it has and shop for what’s missing. That flow works without an account or AI in standalone mode. Chef’s optional answers are a separate part of the experience.
- The [project skill index](../CONTRIBUTING.md#rag-chef-project-skills) includes product discovery, diagnosis and refactoring. Skill validation establishes no household outcomes. Preserve the uncommitted skills and unrelated work in the current checkout.
- The [three-dinner household trial](everyday-dinners.md#one-week-household-cooking-trial) and [ten-minute debrief](everyday-dinners.md#ten-minute-debrief-after-the-first-dinner) are ready. The table is intentionally blank. No household findings were supplied in the previous chat. The [UI review](ui-improvement-plan.md) records fixes already made, not a list of open bugs.

## Which skill to use

Start with discovery, then follow the question. Choose only the skills that fit the evidence.

| Question | Skill |
| --- | --- |
| What consequence for the cook makes this worth working on? | [`ragchef-product-discovery`](../.agents/skills/ragchef-product-discovery/SKILL.md) — compare the evidence and choose one reversible test. |
| What actually happened at a recent meal? | [`ragchef-household-interview`](../.agents/skills/ragchef-household-interview/SKILL.md) — use the existing debrief; don’t invent a participant or their answers. |
| Can a new cook choose dinner and find what to buy without AI? | [`ragchef-first-dinner`](../.agents/skills/ragchef-first-dinner/SKILL.md) — distinguish a setup failure from a decision the cook didn’t know how to make. |
| Could the cook reach the control or tell what changed on a phone? | [`ragchef-mobile-accessibility`](../.agents/skills/ragchef-mobile-accessibility/SKILL.md) — check one transition; distinguish browser emulation from a screen-reader session. |
| Did the cook buy the wrong amount? | [`ragchef-shopping-accuracy`](../.agents/skills/ragchef-shopping-accuracy/SKILL.md) — trace one ingredient. A dinner shortage and a shared weekly total can both be correct; check the [shopping behavior](guide.md) before proposing a math fix. |
| Did Chef suggest the wrong dish, invent a fact, or withhold a supported answer? | [`ragchef-answer-quality`](../.agents/skills/ragchef-answer-quality/SKILL.md) — locate the first wrong value and choose the [evaluation](evaluation.md) that measures it. |
| Did a Plan Chat question alter a proposal or pause Apply? | [`ragchef-plan-chat`](../.agents/skills/ragchef-plan-chat/SKILL.md) — distinguish the saved kitchen, the proposed edit and a hypothetical comparison. |

## Plan to return

1. **Decision and evidence.** Name the cook’s task and why this is the next decision. Cite the relevant file or a volunteered, anonymous observation. Keep what a cook did, what a synthetic test shows, and what you suspect separate.
2. **Smallest next test.** Describe who does what, what to observe, and what would change the recommendation. If there’s no household account yet, a useful starting task is “Choose tonight’s dinner and show me what, if anything, you’d buy.” Let the cook choose the path. A smooth dinner is a valid result.
3. **How to decide.** Give the baseline (or how to collect it), one outcome with a denominator, and one thing that must not get worse. For the starting task, count unassisted completions out of attempts; don’t credit an answer that treats an unknown pantry amount as enough. State when to proceed, revise, or leave the app alone.
4. **If the evidence supports a change.** Name the smallest change, the likely file or workflow it touches, and one focused before/after check from the chosen skill. End with the first action the maintainer can take. Don’t run model evaluations, add telemetry, or access a personal kitchen to produce the plan.
