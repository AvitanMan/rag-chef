---
name: ragchef-eval-comparison
description: Compare RAG Chef baseline and candidate evaluation reports or design a repeatable before/after experiment. Use for case regressions, answer stability, retrieval, withholding, side effects and model latency.
---

# Did Chef improve on the same cases?

Start from the requested claim. For a single incorrect answer use [answer quality](../ragchef-answer-quality/SKILL.md) to locate the failing layer. For a comparison, read the [evaluation guide](../../../docs/evaluation.md) and the runner for the measured behavior. If given reports, analyze them first. Report comparison requires no model calls.

## Freeze the comparison

- Record the intended change, exact revisions or reviewed source hashes, evaluator, corpus, labels, splits, runtime, model and embedding digests, configuration and what would count as a regression. Check which files the [fingerprints](../../../tools/recipes/evaluation-fingerprints.mjs) actually cover. The relevance ranker and journey runner hash selected inputs. Record changed dependencies outside those lists separately.
- Preserve identical input IDs, expected outcomes, fixture state and scoring rules across both sides. For a model swap hold the app fixed. If several factors changed, bound the claim to the combined change. Separate stale, partial or incompatible runs and explain what prevents a comparison.
- Use development cases to iterate, calibration to choose thresholds, and frozen held-out cases to evaluate the final candidate. Reserve fresh phrasings with independent expectations before inspecting results. Keep supplementary probes outside the fixed suite totals.
- When running evaluations is in scope, use synthetic fixtures and installed local Ollama models. Run suites sequentially on an otherwise quiet host. Alternate baseline and candidate runs where practical. Preserve every report in a distinct private path. Avoid the personal kitchen, local-catalog snapshot, downloads and paid substitutions. If a prerequisite is missing, name the unrun check.

## Choose the matching evidence

| Question | Runner from repository root | Compare separately |
| --- | --- | --- |
| Did ranking improve? | `pnpm recipes:relevance-eval --report output/playwright/base.json`, then on the candidate add `--baseline output/playwright/base.json` and use a new `--report` path | Use the [native comparison](../../../tools/recipes/evaluate-relevance.mjs). Check semantic and forced lexical results on calibration and held-out splits, retention, abstention, exclusions, exact-title rank and context precision. |
| Was the correct evidence found and the claim verified? | `pnpm recipes:rag-eval --report output/playwright/rag-before.json` and a distinct after path | Compare recall@6, acceptance of supported claims and false acceptance on each split. The lexical and numeric baselines inside each report are separate from the previous build. |
| Did cooks receive usable answers? | `pnpm recipes:grounding-eval` → `chef-*/grounding-results.json` | Separate original and focused cooking cases, useful answers, correct refusals, guards, permitted and unexpected withholding, and execution failures. A guard can still pass while usefulness drops from 5/5 to 4/5. |
| Did the full interaction stay correct and fast? | `pnpm recipes:journey-eval` → `journeys-*/journey-results.json` | Use full fixture journeys. Separate setup actions, blocked turns and model-attempted latency. Check unchanged kitchen on answer turns and unchanged catalog. A subset supports diagnosis only. |

## Inspect the differences

For matched RAG v2, grounding v3 or full fixture journey v3 reports, use [compare.mjs](scripts/compare.mjs). Supply equal numbers of explicit paths in trial order, one suite at a time. For repeated runs put all baseline paths before `--vs` and all candidate paths after it.

```sh
node .agents/skills/ragchef-eval-comparison/scripts/compare.mjs \
  output/playwright/rag-before.json --vs output/playwright/rag-after.json
```

The helper reads saved outcomes and lists every case with a non-pass or withholding on either side. It checks input compatibility and groups source and model digests within each side. Inspect native gates, coverage, answer content and timings separately. Exit zero means comparison completed. A single pair establishes observed differences only. For variable outputs repeat matched trials and report how often each case passed on each side. Flag newly intermittent cases even if the average improved. If repeats are unavailable, say stability is unknown.

Report gains and losses by ID, counts with denominators, gate failures and whether the change merits adoption. Keep failed attempts and timeouts visible. For latency report sample size, median and p95, cold-start handling, time budget and unreliable samples. Faster withholding or skipped generation can mask a regression. Report measured calls when available. Timing fields alone cannot establish exact call counts. For Plan Chat probes also count unintended proposals, Apply changes and saved mutations. Keep raw reports and household data private.
