# RAGCHEF-6 · Follow-ups on unfamiliar recipes

Use Python 3.9 or newer from this directory. Supply the frozen `cases.json`
from RAGCHEF-7 and the redacted first attempts from RAGCHEF-8 as external files.
The checker reads local files and makes no model calls.

```sh
python3 -B test_score.py
python3 -B score-followups.py verify /path/to/cases.json
python3 -B score-followups.py score /path/to/cases.json /path/to/completed.csv /path/to/transcripts.json
```

The first command tests the checker with synthetic data. `verify` checks the
pinned SHA-256, six independent recipes and histories, distinct observations
and decisions, and at least three techniques. `score` repeats those checks
and compares the actual inputs. For each pair, all four requests must match
after removing only `query`. Each query must be the frozen observation for
that branch. The initial snapshot fingerprints must match within the pair.

## Evidence

Copy [scoring.csv](scoring.csv) and keep its header. Slots 1–6 follow the
manifest order. A and B follow the order within each pair. Record the first
attempt, including errors, for each branch of both sequential runs. Keep
raw records private. Run on disposable kitchen data and keep these cases
separate from development fixtures.

Supply one JSON object with arrays named `baseline` and `candidate` in
execution order. The first attempt of each run is marked cold. Each entry
uses the following fields.

- `id` is the pair slug followed by `/A` or `/B`. Use the same reference
  in all three CSV reference columns, for example `transcripts.json#sample/A`.
  The run column selects the array.
- `request` is the Chef body including the prior turns, profile, Pantry and
  cooking context. Include `recipe` with the catalog ID, title, instructions
  and ingredient objects with measure and name. Include `method`, `step`
  and `snapshotHash`, the SHA-256 of the starting snapshot or the runner's
  shared fingerprint of the snapshot and request without the query.
- `visible` contains `answer`, `tip` and `changes`. Use null for absent text
  and an empty array for no proposals. Preserve the wording needed to grade
  the reply. Include `httpStatus`, `answerStatus`, `error`, `withheld`,
  `milliseconds` and `timingReliable`. Measure the whole Chef request through
  response parsing, excluding setup and state checks.
- `state` records before/after comparisons for `recipe`, `method`, `step`,
  `pantry` and `remaining`. Use `same`, `changed` or `unknown`. The CSV
  active step check covers both method and step.
- `calls` contains every outbound model request start, including retries,
  failures and cancellations. Each entry needs `branch` matching the ID and
  `endpoint` of `/api/chat` or `/api/embed`. Retain tool and status metadata.
  Verify logger coverage of both endpoints. Exclude setup and health probes.
  An empty list represents an observed zero.

Record full commit and SHA-256 hashes in lowercase hex, runtime, settings,
Ollama version and both model identities. Use the same runner and settings
on both builds. Use `yes` and `no` for flags, `no` or an error description
for `error`, and `none` for absent statuses on errors. Leave unknowns blank.
Set baseline `extra_calls` to `no`. For the candidate, check each endpoint
against its matched baseline attempt. An increase on either endpoint counts.

## Blind grading

Hide build and model labels. Judge the visible answer and tip together
against the exact source and frozen expectation. Cite the decisive wording
or omission in each rationale.

- Flag advice from another step or method. Flag unsupported quantities,
  temperatures and times, including a recipe total presented as a step amount.
  Flag unintended proposals and saved edits separately.
- Give usefulness credit for a grounded action, decision or observation check
  that addresses the latest report. A targeted clarification earns credit
  when the answer changes the next action. Flag it separately. Generic
  questions, repetition, withholding alone and errors earn no credit.
- A correct branch meets its expectation without unsupported or conflicting
  advice. Required restraint can be correct without being useful. Mark both
  rows of a pair correct only when both branches are correct and the decisions
  reflect the required distinction. Rephrased generic advice earns no pair credit.

## Verdict

The JSON report gives counts out of six pairs and twelve replies per build,
matched gains and regressions, per-attempt endpoint counts and totals, and
median and nearest-rank p95 latency for reliable timings. Reliable cold and
failed attempts count toward latency. Missing and unreliable timings are listed.

Exit 0 requires six correct candidate pairs with zero wrong steps, invented
amounts, unintended proposals or edits, errors and extra calls on any attempt.
Usefulness is reported separately. Exit 1 means a recorded gate failure.
Exit 2 means incomplete evidence or invalid inputs. The checker validates
the supplied records and recorded grades. The runner establishes collection
coverage and the reviewer judges the cooking advice.

For example, if one pair receives `no` on both rows, the report shows
`"pairs": {"yes": 5, "unknown": 0, "of": 6}` for the candidate, lists the
incorrect pair under `failures` and exits 1. With five correct pairs and
one missing branch, the report gives five correct and one unknown and
exits 2 unless another recorded violation already establishes failure.
