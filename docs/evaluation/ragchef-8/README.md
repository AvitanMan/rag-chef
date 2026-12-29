# RAGCHEF-8 · Review paired cooking replies

Use the frozen `cases.json` from RAGCHEF-7. The harness compares the last
main revision before the sauce follow-up change with the revision after
the reserved-ingredient change. Dependencies changed between them, so the
comparison measures the two complete builds. It cannot isolate a single PR.

| Build | Commit |
| --- | --- |
| Baseline | `3da46f952f259f07ccdb464215705ca6636acf69` |
| Candidate | `cd616fe08cfd21d10ecd45e0058cdebd6d8f654c` |

## Run once on a quiet machine

Use Node 22, pnpm, Git with both revisions available, tar and local Ollama
on port 11434. Both lockfiles must already be cached for offline installs.
Install `qwen3.5:9b` and `nomic-embed-text:latest` locally before running.
The harness records both model digests and rejects drift. Allow space for
two disposable builds. From the repository root, supply fresh output paths.

```sh
mkdir -p output/playwright
node tools/recipes/compare-observations.mjs /path/to/cases.json output/playwright/observations
node tools/recipes/review-observations.mjs output/playwright/observations output/playwright/review
node tools/recipes/review-observations.mjs --check output/playwright/observations output/playwright/review
```

Use the last command to recheck an existing export without rerunning any
model calls. It verifies both archived runners, pins, call logs, requests,
state comparisons, transcript contents and the blind mapping.

The runner uses Git archives, the isolated journey environment and synthetic
data. It holds the recipe, method, selected step, prior turns, saved dinner
and a 300 g Pantry item fixed across both observations. Only the observation
enters the next question. Labels stay outside the Chef request.

Each build makes twelve consecutive requests in manifest order. The loopback
proxy logs model request starts by branch and endpoint, including retries.
Setup and health probes are outside the timed interval. The elapsed time
covers the Chef request through JSON parsing. Keep the first attempt,
including errors. The first measured turn can include model loading.
The session step is checked in the request harness. Recipe and kitchen
snapshots come from the isolated APIs. The harness renders the app's React
answer and tip after checking the source step. It measures neither browser
paint time nor interactive navigation.

## Grade before unmasking

1. Give the reviewer only `blind.json`. Each pair has two randomly ordered
   reply sets. Within each set the two replies follow the frozen A/B order.
2. Apply the RAGCHEF-6 protocol to the visible answer and tip together.
   Record each next action or omission, usefulness, correctness, wrong steps,
   invented quantities and useful clarifications. Both correct decisions must
   differ in the required way to earn pair credit. Freeze those grades.
3. Use `key.json` to identify the builds for each pair. Copy the grades
   into the scoring sheet, adding the pins, timings, proposals, state checks
   and endpoint counts from `pins.json` and `transcripts.json`. Compare calls
   per endpoint and matched branch. Report both gains and regressions.

Keep the raw directories and key private. Inspect the reduced synthetic
transcripts before sharing. They retain the original questions and rendered
wording, fixture identifiers, source steps and ingredients. The full kitchen
snapshots, provider prompts, raw responses and local paths stay out of the
export. A completed comparison can still miss the product threshold.
