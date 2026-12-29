# RAG Chef

RAG Chef connects Pantry, saved dinners, Shopping and cooking. Start with the
current request and follow the one route that fits it.

| Task | Start here |
| --- | --- |
| Resume a thread, find the right worktree or write a handoff | [Handoffs and template](docs/handoffs.md) |
| Trace an ingredient, dinner shortage, weekly amount, purchase, deduction or Undo | [Ingredient workflow map](docs/map/CONTEXT.md) |
| Find regression checks for a quantity change | [Change impact by behavior](docs/map/effects/CONTEXT.md) |
| Choose a project skill for discovery, accessibility, debugging, refactoring or release | [Skill directory](CONTRIBUTING.md#rag-chef-project-skills) |
| Trace Ask Chef cooking questions, evidence, tips, verification or fallback | [Ask Chef workflow](docs/map/processes/ask-chef.md) and [regression checks](docs/map/effects/ask-chef.md) for `codex/cooking-coach` |
| Diagnose another Chef answer or a proposed kitchen edit | [Answer quality](.agents/skills/ragchef-answer-quality/SKILL.md), [Plan Chat](.agents/skills/ragchef-plan-chat/SKILL.md) or [evaluation](docs/evaluation.md) |
| Locate a Worker, write boundary or service contract | [Service ownership](docs/service-boundaries.md#ownership-and-dependency-direction) and [contracts](service-contracts.json) |
| Set up, verify or review a change | [Setup](README.md), [isolated checks](CONTRIBUTING.md#check-a-change) and [source and data rules](CONTRIBUTING.md#source-and-data-rules) |
| Extend the map | [Map maintenance](docs/map/CONTEXT.md#maintaining-the-map) |

Before editing, confirm the checkout with `git status --short --branch -uall`.
Preserve existing changes, including untracked files. Use disposable kitchens
for experiments. Treat handoff prompts as historical context, with the current
request defining the scope.
