# Contributing

Use Node 22 and the pnpm version pinned in `package.json`. Follow the README's
fresh-install instructions, then work on a focused branch with a clear before
and after behavior.

## Check a change

Run `pnpm typecheck`, `pnpm lint`, and `pnpm test`. For browser behavior, install
Chromium and WebKit with `pnpm exec playwright install chromium webkit`, then run `pnpm test:e2e` and `pnpm test:smoke`.
Setup changes also need `pnpm test:setup`, which starts with an empty disposable
database. Collector changes need the Python environment described in the guide
and `pnpm recipes:test`.

Development-server and theme changes need `pnpm test:dev`. It checks the actual
development app with connected and unavailable HMR sockets, including browser
error handling and theme persistence. It uses its own database and port.

Place deterministic rule tests in `tests/unit/` and in-process integration tests
in `tests/integration/source/`. `pnpm test:unit` runs the unit tests, and
`pnpm test:source` runs both groups. HTTP checks against disposable workers live
in `tests/integration/runtime/`. Playwright specs and configs live under
`tests/browser/`. CI checks the app and tests with separate TypeScript projects.

Add tests for behavior that could regress, including failure and recovery paths.
Keep small presentation changes easy to review with screenshots. The test runner
uses isolated project/database copies; do not point browser tests at a personal
kitchen on port 3000.

For RAG changes, use the relevant real-model evaluations in
[docs/evaluation.md](docs/evaluation.md). Report model and code fingerprints,
denominators, withholding, and failures. Do not tune against held-out labels or
present provider-mocked checks as evidence of model quality.

## RAG Chef project skills

Open a new agent thread in this project and describe the task. In Codex, mention a skill by name, such as `$ragchef-plan-chat`. In Zed, pick it from the `/` menu. These project skills guide development and testing.

| When you want to… | Skill | Example request |
| --- | --- | --- |
| Learn what happened at a real dinner | [Household interview](.agents/skills/ragchef-household-interview/SKILL.md) | “Give me a ten-minute interview about the last time someone shopped for one of our dinners.” |
| Decide what to improve next | [Product discovery](.agents/skills/ragchef-product-discovery/SKILL.md) | “We needed a second grocery trip. What should we test before changing Shopping?” |
| Make the first dinner easier to reach | [First dinner](.agents/skills/ragchef-first-dinner/SKILL.md) | “Where might a new cook get stuck choosing dinner without setting up AI?” |
| Make a phone workflow accessible | [Mobile accessibility](.agents/skills/ragchef-mobile-accessibility/SKILL.md) | “Can I open tonight’s shopping list with the keyboard and tell which quantities are for the week?” |
| Check what someone actually needs to buy | [Shopping accuracy](.agents/skills/ragchef-shopping-accuracy/SKILL.md) | “Dinner says 200 g of rice but Shopping says 300 g. Is that right?” |
| Fix an irrelevant or unsupported answer | [Chef answer quality](.agents/skills/ragchef-answer-quality/SKILL.md) | “Chef called an 11-minute roasting step the total cooking time. Where did the claim come from?” |
| Diagnose a Plan Chat follow-up | [Plan Chat](.agents/skills/ragchef-plan-chat/SKILL.md) | “Why did asking about skipping a purchase pause Apply?” |
| Separate code while preserving behavior | [Safe refactor](.agents/skills/ragchef-safe-refactor/SKILL.md) | “Review the risks of extracting a shared quantity helper and identify the checks it needs.” |
| Decide whether a test earns its place | [Test relevance](.agents/skills/ragchef-test-relevance/SKILL.md) | “If we remove this browser test, which purchase bug could slip through?” |
| Check what a change might break | [Change impact](.agents/skills/ragchef-change-impact/SKILL.md) | “Could moving the revision check earlier break a retry after a lost response?” |
| Verify a release or diagnose a failed check | [Release verification](.agents/skills/ragchef-release-verification/SKILL.md) | “Which checks cover the current PR head, and did this failure also happen on the base?” |
| Compare Chef evaluation runs | [Evaluation comparison](.agents/skills/ragchef-eval-comparison/SKILL.md) | “The pass rate stayed the same. Did any answers become less useful or less reliable?” |
| Map a workflow for future sessions | [ICM Architect](.agents/skills/icm-architect/SKILL.md) | “Map the path from a checked shopping item to a confirmed pantry batch.” |

Start at [AGENTS.md](AGENTS.md) for the [ingredient workflow](docs/map/CONTEXT.md)
and [session handoffs](docs/handoffs.md). The project-local ICM Architect skill
is an unmodified copy of [RinDig/icm-architect at 8bc2f56](https://github.com/RinDig/icm-architect/tree/8bc2f5610d3843b3ffa31a142effe6b6337fef3c)
with its [MIT license](.agents/skills/icm-architect/LICENSE). Keep its templates
and scripts in the skill directory. The app has no dependency on them.

## Source and data rules

Preserve deterministic exclusions, source wording and attribution, explicit
quantity uncertainty, revision conflicts, and recovery. Changes suggested by a
model must remain separate from saved recipe and kitchen facts.

Use original synthetic data in tests and demonstrations. Add sources only after
reviewing the permissions for display, storage, indexing, embedding and reuse.
Keep source notices attached to imported text. Never include keys, local
databases, private recipe runs, or personal kitchen backups in a PR.

## Pull requests

Describe the user-visible problem, resulting behavior, verification performed,
and any remaining limitations. Keep unrelated work separate. Include screenshots
for UI changes and source provenance for new content. All required checks must
pass before merge.
