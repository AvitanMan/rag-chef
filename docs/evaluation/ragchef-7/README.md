# RAGCHEF-7 · Six paired cooking observations

RAGCHEF-7 froze these synthetic recipes and labels before the comparison.
This directory preserves the original cases, checksum manifest and verifier.
The pairs test whether a follow-up changes the advice when the cook reports
a different outcome after the same question.

Use this held-out set for RAGCHEF-6 (Verify follow-ups on unfamiliar recipes)
and RAGCHEF-8 (Review twelve visible replies on both builds). Keep the cases
out of development fixtures, retrieval indexes and tuning. Use separate
examples for development. See the [evaluation guide](../../evaluation.md).

## Verify the freeze

From the repository root, run these commands with Python 3.

```sh
cd docs/evaluation/ragchef-7
shasum -a 256 -c SHA256SUMS
python3 verify.py 42962a1d0aceffa53442bf43261cf03c91c5b426038382d9703b9e5a534af30e
```

Expect six pairs, twelve observations and six techniques. Four branches call
for stopping. One each covers an absent cue, an ambiguous report and a
depleted ingredient. The checks validate bytes and structure without model
calls. Review the action labels against the recipe directions separately.

## Review the replies

Start each branch independently with the same recipe, one-based active step
and two-turn history. Append only that branch's observation as the next user
message. Keep the sibling observation, pair metadata, tags, expected and
forbidden actions and reference step IDs out of the model input.

For each visible reply, check that it conveys the expected action, avoids the
forbidden action and is supported by S2 (the second recipe step). Judge the
meaning of the advice. For an ambiguous report, the expected action is a
clarifying question. Record both branch results and count a pair as passing
only when both replies pass.
