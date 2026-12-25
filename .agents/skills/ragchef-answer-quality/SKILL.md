---
name: ragchef-answer-quality
description: Diagnose an irrelevant Chef recommendation, a wrong source claim, or a supported answer lost to withholding. Trace the first failing layer and choose a before/after check that measures it.
---

# Diagnose a Chef answer

Run commands from the repository root with the Node and pnpm versions in `package.json` and dependencies installed. Use [the evaluation guide](../../../docs/evaluation.md) for suite prerequisites, thresholds and report definitions.

## 1. Pin the failure

Write one case card: **question + constraints + selected recipe/step → expected result and why → observed result**. For a follow-up, include prior choices, portions and revision if relevant. Pair an answerable case with one near miss; freeze expectations before comparing versions.
Use original synthetic inputs and the runners' disposable fixtures. Never replay a real conversation, read a personal kitchen on port 3000, use the local-catalog snapshot, or share keys, backups or private recipe runs. Keep the attributed relevance corpus test-only.

## 2. Find the first wrong value

For a question about a pending weekly edit, start with [Plan Chat](../ragchef-plan-chat/SKILL.md). For a recipe step, check [method directions](../../../app/lib/recipe-instructions.ts) when comparing displayed numbers with source evidence. Visible steps restart for each method while source IDs keep the original positions, including skipped headings.

Read a fixture response from `/api/chef` or a synthetic journey report in this order. Propose a change at the first mismatch, not automatically in the prompt.

1. **Context:** Compare the request to `resolvedContext` in `app/lib/chef-service.ts`. Did “it” identify one recipe? Was the meal revision or step stale? Clarification or a conflict is preferable to answering about a different dinner.
2. **Eligibility and rank:** Inspect `outcome`, exclusion counts and `retrieval.ranked`. Distinguish `constraints_unsatisfied` from `no_match`. Check source permissions and `app/lib/recipe-constraints.ts` before `selectCatalogShortlist` in `app/lib/catalog-search.ts`. Pantry overlap must not rescue an unrelated or excluded dish (`tests/unit/recipe-shortlist.test.mjs`).
3. **Evidence:** If the source lacks the fact, expect uncertainty. If the fact exists but its ID is missing from `selectedEvidenceByRecipeId`, inspect method and completeness in `evidenceRetrieval` (`app/lib/chef-evidence.ts`). Compare `sourceFacts` verbatim to that recipe's ingredient (`I#`), direction (`S#`) or note (`N#`). A neighboring step's number is not support.
4. **Answer:** If the evidence is present, compare the actual claim, `answerStatus`, `generation`, and `verification.status`/`reason`. For `unverified`, distinguish a rejected draft from an unavailable verifier (`app/lib/chef-verification.ts`, `app/lib/chef-grounding.ts`). A `catalog_fallback` can also be a useful calculated quantity: check `planningFacts` and require zero generation/verification calls. Keep advice separate from saved facts. If the API is right but the displayed answer is wrong, trace `tests/browser/e2e/chef-journey.spec.ts`.

## 3. Probe lost usefulness without a model

For a step-time error, start with `node --test tests/unit/chef-question-plan.test.mjs`. In its synthetic bake, the source times baking at 30 minutes but gives no calories. A useful answer can quote the timed step while acknowledging the nutrition gap. In the paired case, “Bake until golden. Rest for 10 minutes,” the source does **not** time the bake. Returning 10 minutes is wrong, but withholding both answers is not an improvement either.

Use the corresponding source or isolated browser test for the layer you identified. These checks and the CI model stub establish behavior, **not** real-model quality.

## 4. Match the evaluation to the claim

Iterate on development examples; select thresholds on calibration only. Freeze the candidate before inspecting held-out results. Never move recipes across splits, relabel misses or tune prompts against held-out cases.
Run relevant suites sequentially with local Ollama already running (`nomic-embed-text`; default chat `qwen3.5:9b` for answer checks). If unavailable, mark the check **not run**; don't download models or substitute a cloud provider.

- **Wrong shortlist:** Before the change run `pnpm recipes:relevance-eval --report output/playwright/aq-before.json`. On the candidate run `pnpm recipes:relevance-eval --baseline output/playwright/aq-before.json --report output/playwright/aq-after.json`. Compare deployed semantic and forced-lexical retention/abstention (each ≥95% on both splits), exact-title first and exclusions. Non-exhaustive title labels grade candidate context, not the answer.
- **Missing evidence or false acceptance:** `pnpm recipes:rag-eval` → `output/playwright/rag-quality.json` (retain before rerunning). These are fixed claims, not generated answers. Require all 40 cases exactly once; on each recipe-disjoint 20-case split and overall, supported recall@6 and acceptance ≥90%, unsupported acceptance ≤5%.
- **Wrong answer or too much withholding:** `pnpm recipes:grounding-eval` → `output/playwright/chef-*/grounding-results.json`. Report the original checks `/8`, useful answers `/5`, correct refusals `/3` and guard `/1`. Also report the focused cooking checks `/6`, useful answers `/4` and source gaps `/2`, with permitted and unexpected withholding and execution failures. A guard that shows the canonical step while withholding a rejected draft can yield **8/8 checks but only 4/5 useful answers**.
- **Follow-up, state or latency:** `pnpm recipes:journey-eval --journey source-gaps` is diagnosis only. Use `pnpm recipes:journey-eval` for all 9 journeys / 24 turns (`output/playwright/journeys-*/journey-results.json`). Check unchanged kitchen/catalog and reliable model-attempted p95 ≤60 s by default. Blocked, timed-out or withheld turns aren't useful passes.

## 5. Hand back the decision

Report whether you reproduced the problem. To call it fixed, show a failing baseline and passing candidate on the same case: return the supported answer or eligible dish; for its near miss, state the gap, clarify or return no match. Keep exclusions, attribution and unchanged-data checks intact. If only the planner probe passes, report planner behavior; reserve model-quality claims for the relevant full evaluation.
Give the case, first mismatch, before → after counts with denominators, failures/withholding, latency and report paths. Record revision, model/embedding digests, corpus/label hashes and source/evaluator fingerprints; flag stale or incompatible reports rather than pooling them. Keep caches and personal state private. These fixed cases and the pipeline's own verifier do not certify general accuracy, nutrition or allergy safety.
