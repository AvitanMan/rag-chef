# Reproduce the v0.9 candidate checks

The [pilot decision](pilot.md#v090-small-pilot-decision) is independent of
these synthetic checks. See RAGCHEF-45 in Aftur for the candidate commit,
suite counts and comparison with v0.8. Keep raw reports in private storage.

Use clean, separate worktrees for the baseline
`b6330f1ee349c3c8c72c893c59b5bffa69733308` and the candidate.
Use Node 22.24.0, pnpm 11.25.0 and Python 3.12.14. In each, install with
`pnpm install --frozen-lockfile`. Use the lockfile's Playwright Chromium and
WebKit. Follow [CI](../.github/workflows/ci.yml) for collector setup.

## Local models

Use Ollama 0.40.26. Check the full digests in the local tags response before
each suite. Treat a mismatch as an unverified comparison.

| Installed model | SHA-256 |
| --- | --- |
| qwen3.5:9b | 6488c96fa5faab64bb65cbd30d4289e20e6130ef535a93ef9a49f42eda893ea7 |
| nomic-embed-text:latest | 0a109f422b47e3a30ba2b10eca18548e944e8a23073ee3f3e947efcf3c45e59f |

Run baseline then candidate on a quiet host. Finish each command before
starting the next. Use the disposable fixture catalog throughout.

```sh
pnpm recipes:grounding-eval --model qwen3.5:9b
pnpm recipes:journey-eval --model qwen3.5:9b
```

For each run, count only new Ollama POSTs to /api/chat and /api/embed in
the server log between start and finish. These are host-wide request counts.
If logs rotate or there is concurrent traffic, mark attribution unknown.
Compare each pair of JSON reports with the
[evaluation helper](../.agents/skills/ragchef-eval-comparison/SKILL.md).
Check digests, useful answers, refusals, withholding, errors, catalog and
kitchen invariants and the 60 s journey budget. Inspect visible answers for
wrong steps and invented amounts. Report nearest-rank p95 including first
calls. Separate model-attempted turns from quick controls.

## Application

Run these on the same clean candidate. The isolated runners build disposable
Workers and check built contracts. Hosted tests use local previews.

```sh
pnpm typecheck
pnpm lint
pnpm services:check
pnpm test:source
pnpm test:integration
pnpm test:e2e --project=desktop
pnpm test:e2e --project=mobile
pnpm test:hosted
pnpm test:hosted-dev
pnpm test:dev
pnpm test:setup
pnpm test:smoke
.venv-recipes/bin/python -m unittest discover -s tools/recipes/tests -v
```

Reconcile each results.json with its browser log, including setup and
first-dinner subruns. Inspect skips, retries, errors and missing projects.
The keyboard dinner test covers a rejected purchase, explicit deduction and
exact Undo without a model. A wrong deduction, crossed household boundary,
wrong step or invented amount blocks release even if automated gates pass.
