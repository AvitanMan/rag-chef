---
name: ragchef-release-verification
description: Check whether RAG Chef release evidence covers the reviewed candidate, attribute a CI failure to the change or its environment, or verify which revision reached main and the four Workers. Use for release readiness, PR checks and post-merge verification.
---

# Which revision passed?

Start at the stage the user asked about. Treat verification as read-only toward shared systems. A readiness check grants no authority to publish, alter protection, rerun remote jobs, merge, migrate or deploy. Respect any review pause. For an authorized release, verify each stage as it happens.

## Identify the candidate

For local work, record the actual base and the state being tested.

```sh
git rev-parse HEAD 'HEAD^{tree}'
git status --porcelain=v1 --untracked-files=all
git diff HEAD --stat
git diff --check HEAD
```

A commit ID alone cannot identify a modified checkout. Compare the intended file list with staged, unstaged, deleted and untracked paths, including relocated tests, migrations, configuration and new Workers. Keep unrelated work untouched. Verify a clean candidate in an isolated checkout or label it a local snapshot with a manifest of reviewed paths and content hashes. Check for omitted dependencies in a fresh copy. Exclude credentials, databases, backups, traces, private reports and editor state. Before publication check the outgoing diff and history for secrets with redacted output.

## Match checks to the reviewed change

- **Local checks.** Read [CI](../../../.github/workflows/ci.yml), [package scripts](../../../package.json) and [rollout checks](../../../docs/service-rollout.md) at the candidate revision. Use pinned Node and pnpm with a frozen install. For full verification cover types, lint, source and built service contracts, source tests, built Worker integration, browser modes and the Python collector. Build before `pnpm services:check:build`. Use synthetic isolated runners. Check both setup projects, hosted preview and development, regular desktop/mobile, development and smoke results. Reconcile report errors, skipped cases, retries and missing projects. A focused `pnpm test:pr` run covers a subset. Keep [real-model evidence](../ragchef-eval-comparison/SKILL.md) separate.
- **Pull request.** Read the live base and head SHAs, draft state, reviews, conflicts, branch rules and required contexts from GitHub. Record run URLs, event, attempt, checked-out SHA and conclusion. Distinguish a push on the head from a pull-request run on a synthetic merge. Verify the latter's base and head parents. Match required contexts to the current change and applicable rules. If requirements are unavailable, say what is known. Refresh immediately before any authorized merge. A new head or base can invalidate earlier evidence.
- **After merge.** Obtain the actual merge or squash commit. Compare its tree with the tested integration tree, or compare the applied changes against the reviewed diff on the same base. Investigate differences. Check post-merge CI on that commit independently. A green run on a later tip leaves the merge revision unverified.
- **Deployment.** Match the built artifact IDs to the deployed gateway, Catalog, Kitchen and Chef versions, common release label, bindings and shared D1 migration specified by [service contracts](../../../service-contracts.json). With authorized operator access verify `GET /api/admin/services` returns HTTP 200, `ok: true` and the intended services and release. A 503 fails readiness. A matching label alone cannot prove artifact identity. Report smoke checks, queue delivery and OAuth separately when applicable. Keep tokens out of URLs and reports.

## Attribute a failure

Capture the first failing assertion, test title, project, log or trace and relevant versions. Separate queue delay, runner failure and test timeout. Reproduce the same check in separate clean copies of the base and candidate with matched commands, fixtures, runtime, browser and thresholds. Install each revision's locked dependencies. Record any differences. If the test moved or was added, establish equivalent coverage or mark the comparison inconclusive.

Classify each failure separately. **New** needs a repeatable candidate failure with a passing base. **Inherited** needs the same symptom on the base. **Environmental** needs evidence isolating the runner or environment. Otherwise use **unknown**. For intermittent results alternate comparable runs and give failures over attempts on both sides. Preserve the original failure even after a green retry. Never waive a required check on attribution alone.

Lead with the first blocking gap. For each relevant stage give the exact revision or artifact, evidence link or local report, and status (verified, failed, stale, unknown or not applicable). State what remains to establish and the smallest next check. If publication is awaiting review, include the reviewed diff, candidate results and draft PR text locally.
