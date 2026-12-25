---
name: ragchef-first-dinner
description: Audit RAG Chef onboarding from an empty local kitchen to a first chosen dinner and shopping list. Use for confusing empty states, starter setup or retries, or reducing the steps before a new cook gets value without AI.
---

# Help a new cook get to dinner

Give the cook one task: **“Choose tonight’s dinner and show me what you’d buy for it.”** Start at the first rendered screen of a fresh standalone kitchen. Finish when the cook has chosen a meal and can identify its shopping needs. A completed setup job, a model connection, or a click on a recipe card is not the outcome.

## Find the first unnecessary step

1. Walk the current path before proposing a tour or redesign. For each decision, note **what the cook sees → what they must do → what tells them it worked**. Mark waits, backtracks and prompts for help. Don’t give a first-time participant the button names.
2. Locate the first stall: is the next action undiscoverable, is the cook unsure what it changes, or did the starter job actually fail? Check [CatalogSetup](../../../app/components/CatalogSetup.tsx) before changing copy. An accepted job is not a ready catalog; a slow job and a failed request need different feedback.
3. Choose one decision to remove, defer or clarify. Keep cautions that matter to the choice: unknown quantities, saved exclusions, and consent before changing pantry stock. Never fill the pantry with fictional stock to make the first dinner look achievable. Standalone setup must not require sign-in, recipe downloads or a model; hosted catalog permissions are a separate flow.

## Try the same task again

Use the [fresh-install test](../../../tests/browser/e2e/first-run.spec.ts) as the reproducible baseline. From the project root, with dependencies and Chromium available, run:

```sh
pnpm test:setup
```

This runs desktop and mobile against separate empty, disposable databases. The test deliberately fails the first starter request, retries, and chooses **Tomato Chickpea Pan**. Check that retry does not duplicate the catalog or alter pantry or meals, and that the chosen dinner opens its shopping list and cooking directions without a Chef call. Never empty a personal kitchen to simulate a fresh install.

For a usability comparison, keep the same task and starting state. Report **unassisted completions / attempts**, where people stopped, and any wrong shopping decision. If timing it, separate waiting for recipes from deciding what to do; do not count the test’s injected failure as normal wait time. Browser checks establish that the path works, not that a new cook understood it. Without observed sessions, label the friction a hypothesis and give the next observation to collect; don’t add analytics by default.

Return one finding: **first stall and evidence → one proposed change → how to tell whether it helped without changing the shopping outcome**.

Adapted from the minimum-path-to-value method in [Corey Haines’s onboarding skill](https://github.com/coreyhaines31/marketingskills/blob/5b2b400eec1e7e1cec76245a715d0b0d4fd2a9c1/skills/onboarding/SKILL.md) ([MIT notice](LICENSE)).
