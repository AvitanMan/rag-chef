# Ask Chef cooking judgment · 21 December 2026 · In progress

## Paste into the IDE

> I want to find out why Ask Chef treats a cook’s report of accidental loss or a missing sensory clue as a request to change the recipe. Read `docs/chef-llm-handoff.md` in the shared JFF checkout and start with `trial-01-b` and `trial-01-d` in the local report it identifies. Work in `codex/cooking-coach` and preserve my uncommitted files. Reproduce the routing error, protect real restrictions and stock questions, then check failed fixes and stopping decisions. Fix causes without hardcoding examples. Keep the existing call budget per attempt. Retest on unfamiliar recipes and fresh follow-ups with local Ollama. Report regressions alongside gains and leave publication to me.

**The candidate remains an uncommitted experiment.** It helped on replays. On six unfamiliar recipes it lost one useful follow-up, and two withheld answers became incorrect advice. These results do not establish better judgment on new recipes.

## Checkout

Run `node docs/map/_tools/check-ask-chef.mjs` in the shared JFF checkout. It locates the cooking worktree and checks the [workflow map](map/processes/ask-chef.md) and [regression guide](map/effects/ask-chef.md). Open that worktree in the IDE and check it before editing.

```sh
git status --short --branch -uall
git rev-parse HEAD
node --input-type=module -e 'import {fingerprintApplication} from "./tools/recipes/evaluation-fingerprints.mjs"; console.log((await fingerprintApplication(process.cwd())).sha256)'
```

- `codex/cooking-coach` at `61b663ad98846252f4a655b4a8ab43c5d1e5146e`. Candidate application SHA-256 `bb540d732c0437e82eb290bb3c81ffdbaa445375a44c1c6d31489702646898d0`. At the comparison there were 64 modified and 13 untracked files, including `app/lib/chef-cooking-result.ts` and `app/lib/chef-cooking-judgment.ts`. The commit alone omits the implementation.
- Open `output/playwright/chef-followups-0mJ6WO/REPORT.md` in the cooking checkout. Paths below are relative to that ignored folder unless noted. `METHOD.md` records the starting build `1c694302…`, pilot and candidate. `cooking-followups.patch` covers only the latest three implementation and three test changes. Preserve both checkouts.

## Start with the failed advice

1. **Did the question reach coaching?** Read `before-vs-after/paths-trial24.md` and `before-vs-after/pairs-trial24.md`. Both pepper reports went through adaptation on both builds. In `trial-01-b`, “avoid losing half my pepper” led to a useful lifting proposal before and a withheld answer after. In `trial-01-d`, “No film to pull up anywhere” should have ended peeling. The full verifier accepted advice to remove soft stains. Trace [intent before coaching](map/processes/ask-chef.md#why-a-report-can-miss-coaching) and compare genuine omissions and pantry questions. Of 24 new turns, four used decision drafts, eight used other coaching and twelve used full answers. Full answers accounted for nine of eleven misses, including four of five adaptations.
2. **Did the action preserve the written target?** Inspect `trial-05-a` in `after-trial24/results.json`. A first draft was filtered before review. The replacement called for a wet line through a biscuit that needed a thin dry line. The independent reviewer accepted that repair. Both calls used the same model. Compare the [review fields](map/objects/chef-answer.md#which-decision-did-the-reviewer-check) with the direction and the displayed advice.
3. **Did the goal change between attempts?** Find `judge-05-d` in `after-fresh24/results.json`. The first review marked the pairing successful but rejected a correct stop. The next review called the same bite unfinished and approved more cream. `CONSISTENCY.md` found two such reversals among 30 candidate replay turns with two complete decision reviews. One replacement helped and the other missed. The reason for the reversals remains open.

The current implementation separates some missing qualities from exclusions. A recovery draft identifies what to protect and what still needs work. The reviewer sees the action without the private diagnosis or verdict. Local checks can reject a “stop” that orders more processing. Keep one draft and at most one independent review per decision attempt, with at most two attempts sharing 20 seconds. Classification, full answers and the existing texture assessment are separate. Preserve source, safety, dietary and kitchen-state checks.

## What the last run established

Blinded AI graders compared rendered answers and unsaved proposals. The runner rendered tips after the answer. The cooking view puts them first. Scores are **useful / partial / missed**. Withheld replies count as misses. Follow-ups are subsets. Compare builds within this run because earlier answers were regraded.

| Sample | Before | Candidate | Better | Worse |
| --- | --- | --- | --- | --- |
| Six unfamiliar recipes, 24 turns | 9 / 4 / 11 | 8 / 5 / 11 | 1 | 1 |
| Their 18 follow-ups | 6 / 4 / 8 | 5 / 4 / 9 | 0 | 1 |
| 201 replays | 84 / 48 / 69 | 96 / 38 / 67 | 19 | 12 |
| Their 138 follow-ups | 58 / 26 / 54 | 68 / 19 / 51 | 16 | 9 |

On the new recipes **0 of 6** candidate answers after a failed fix were fully useful, down from one. Both builds stopped correctly on two of three completed goals and missed all three final decisions needing more work. On replays the candidate correctly stopped soaking tangy pickles and returned only chewy oat centers to the oven. It lost useful advice about gentle stirring, salty caper centers and powder under foam. See `NEW-RECIPES.md` and `TABLES.md`.

- Local `qwen3.5:9b`, Ollama 0.40.25, Node 24.24.0, temperature zero. Both builds ran the new cases live. The comparison reused 177 matching live starting recordings on replays. All candidate turns ran live. Each build had its own history. The synthetic service runner used a selected recipe and step, scripted reports and disposable kitchens with semantic retrieval off. There was no household trial.
- New turns used 66 → 68 calls, median 9.38 → 9.53 s, p95 17.82 → 18.25 s. Replays used 615 → 653 calls, median 5.52 → 5.85 s, p95 14.88 → 15.05 s. No call failed. All 450 executions matched step evidence and preserved kitchen and catalog hashes. No proposal was applied.
- At that build `pnpm typecheck`, `pnpm lint`, `pnpm test:source` (1,442), `pnpm test:integration` and six stubbed browser checks passed. Live `pnpm recipes:grounding-eval` passed 14/14 and `pnpm recipes:journey-eval` passed 24/24 turns in nine journeys. See `offline.log`, `live.log` and `worker-identity.log`. Those checks missed the judgment failures above.

## Recheck the comparison

The frozen app copies under `output/playwright/` in the cooking worktree are `chef-judgment-H1Rddc/revised/` (before) and `chef-followups-0mJ6WO/candidate/` (after). Verify their fingerprints before using them. Both depend on local files outside Git. If a copy is missing, the commit alone cannot reproduce its results.

To check the recorded totals offline, copy `chef-followups-0mJ6WO`, `chef-judgment-H1Rddc` and `chef-routing-wT7nfS` as siblings in a disposable location. In the copied `chef-followups-0mJ6WO` run `node audit.mjs tally before after trial24` for the new recipes and `node audit.mjs tally before after` for the replays. These commands rewrite the copied tallies using the existing blinded grades. See `trial-protocol.md` for how to grade new answers.

## Retest

Treat all 225 turns as replays now. Use the [focused checks](map/effects/ask-chef.md#practical-questions-and-follow-ups) and keep new conversations unseen until after editing. Use `trial24.json` for the input format. Set expectations in advance for initial clues, a failed attempt, a partial recovery and a final decision. Include both achieved and unmet goals.

From the cooking root, set `cases` to the input file and `build` to the absolute root of the build to test. Use a new directory for each build and identical questions with independent history. Run live suites sequentially against loopback Ollama only.

```sh
(
  set -eu
  run_dir=$(mktemp -d "$PWD/output/playwright/chef-next-XXXXXX")
  cp output/playwright/chef-routing-wT7nfS/run.mjs "$run_dir/"
  cp "$cases" "$run_dir/cases.json"
  cd "$build"
  node "$run_dir/run.mjs"
)
```

Record application, evaluator, fixture and model fingerprints and runtime versions. Grade the visible answer before inspecting private labels. Count decision turns once by the separate `result` in `suggest_cooking_tip`. Report retries, withholding, wrong advice, calls, latency, evidence and unintended state changes separately.

## Historical model run

The earlier reports in the cooking checkout `output/playwright/chef-routing-wT7nfS/REPORT.md` (`5a98131a…`) and `output/playwright/chef-judgment-H1Rddc/REPORT.md` (`1c694302…`) preserve the prior routing and judgment work.

The [20 December handoff](chef-llm-handoff-2026-12-20.md) covers reserved portions. Its six successful questions belong to an earlier build. The older `c20aa8a7…` corn and rose-water findings are covered in the [historical regression notes](map/effects/ask-chef.md#what-changed-since-the-handoff).
