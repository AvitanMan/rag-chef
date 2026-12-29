# RAG Chef · Plan the next improvement

15 December 2026 · Historical planning snapshot

For the later cooking implementation and evidence, use the [current cooking handoff](chef-llm-handoff.md). The prompt and checkout details below describe the earlier planning session.

## Paste into a new chat

> Read `$HOME/Documents/JFF/docs/next-chat-planning-handoff.md`. Help me plan the next RAG Chef improvement. I want Ask Chef to feel like a personal chef beside me while I cook. Inspect the cooking worktree and existing evidence read-only. Compare the strongest opportunities, recommend one, and give me a short phased plan with success criteria, risks and the smallest useful verification. Avoid duplicate tests. Stop after the plan. No edits, test runs, model calls or Git changes.

## Start in the right checkout

| Location | What to use it for |
| --- | --- |
| `$HOME/Documents/JFF` | Read the [current handoff](improvement-roadmap-handoff.md#local-cooking-assistant) and local reports here. Shared `main` is at `8c14f20` with extensive existing changes. |
| `$HOME/.codex/worktrees/cooking-coach/JFF` | Inspect the actual assistant on `codex/cooking-coach`. Nine app files and ten test files are modified on top of `61b663a`. These edits are uncommitted. The handoff inside this worktree stops at Priority 3. |

Check `git status --short --branch`, `git status --short -uall` and `git rev-parse HEAD` in both locations before drawing conclusions. In the cooking worktree inspect `git diff HEAD`. Compare `git diff --binary HEAD | shasum -a 256` with `changesSha256` in the [latest evidence](../output/playwright/cooking-followups-2026-12-15-bkPdpp/evidence.json). If they differ, identify the drift. The commit alone omits the assistant changes.

## The decision

Choosing Egg & Pea Fried Rice worked. The concern was irrelevant or confusing step help. The target is a short, useful next action that fits the cook’s experience, the active step and their latest question. The improved version has synthetic evidence only. Household usefulness and acceptable waiting time remain unknown.

**Start by comparing time to useful help with the quality of the guidance.** Could a cook get a helpful answer sooner while keeping every displayed claim checked? Consider whether rejected tips or narrow troubleshooting phrases leave bigger gaps. Treat each explanation as a hypothesis. The evidence below comes from different builds.

| Evidence | What it tells us |
| --- | --- |
| [Latest follow-ups](../output/playwright/cooking-followups-2026-12-15-bkPdpp/evidence.json) | Switching steps stopped an old ingredient from confusing a quantity answer. The visible three-turn discussion remained available. Qwen correctly resolved “them” to the eggs in 19.4 seconds. Three focused source checks and two distinct browser flows passed. |
| [Troubleshooting](../output/playwright/cooking-troubleshooting-2026-12-15-ZyI1Ex/evidence.json) | The clumping answer went straight to tossing and stirring in 19.9 seconds. The extra prompt hint depends on a recognizable problem and one matching motion. |
| [Technique and timing](../output/playwright/step-coaching-2026-12-15-cfbXs7/evidence.json) | Dicing and curds used built-in explanations after model review. Chef acknowledged missing egg minutes. The earlier 14/14 grounding checks included one permitted withholding. |
| [Earlier inventory](../output/playwright/cooking-coach-2026-12-15-vaZBJK/test-identity-audit.json) | Use this alongside the newer reports and current tests to spot overlap. The original practice launcher uses a stub. `Cook with Chef.command` uses local Ollama with `qwen3.5:9b` and a pinned application patch. |

## What the plan should contain

Use [product discovery](../.agents/skills/ragchef-product-discovery/SKILL.md) and [answer quality](../.agents/skills/ragchef-answer-quality/SKILL.md). Trace the first relevant decision in the cooking checkout. Start with `app/lib/chef-request.ts` and `use-chef-request.ts` for conversation context, `chef-question-plan.ts` and `chef-service.ts` for routing, `chef-cooking-tip.ts` and `chef-verification.ts` for review, and `app/components/CookingWorkspace.tsx` for presentation.

- Recommend one reversible change. Explain the benefit, uncertainty, tradeoffs, likely files and implementation order. Defer model replacement or retrieval changes unless evidence points there.
- Define a useful answer, a measurable baseline or explicit unknown, and when to proceed, revise or stop. Separate verified model answers, calculated facts, built-in guidance, withheld drafts and failures. Count the delay until a usable answer appears.
- Identify coverage to reuse and only the missing cases. Check the [evaluation guide](evaluation.md) before proposing later verification. Keep cross-version results separate. Preserve required release checks.

## Boundaries

Keep recipe attribution, step restrictions, profile exclusions, deterministic quantities, correction limits, timers and read-only kitchen behavior intact. Keep personal data, credentials, private trial materials, the local catalog and port 3000 out of scope. Leave open sessions and all worktrees untouched.

[Roadmap](improvement-roadmap.md) priorities 1–3 are complete locally. The [Priority 4 shopping observation](improvement-roadmap-handoff.md#priority-4-observation) is pending. Dinner selection alone says nothing about shopping comprehension. Priority 5 covers evaluator fingerprints before ranking comparisons or release claims. PR and CI status is historical. Recheck live status before any future integration.
