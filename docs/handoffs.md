# Resume work in the right checkout

Choose the thread by task. The linked notes record the evidence and decisions
at the time of each handoff. A later date on another thread does not supersede it.

| Thread | Where the work lives | Last recorded state and next step |
| --- | --- | --- |
| [Ask Chef cooking answers](chef-llm-handoff.md) | `codex/cooking-coach` · the [workflow map](map/processes/ask-chef.md) and handoff live in the shared checkout | 21 Dec 2026 · Uncommitted experiment. Useful answers rose on replays but fell from 9 to 8 of 24 new turns. Trace why a cook’s report becomes a recipe change before coaching. |
| [Shopping observation](improvement-roadmap-handoff.md#priority-4-observation) | Shared checkout for the plan, private practice kitchen for the session | 15 Dec 2026 · Prepared. A household observation is still needed to judge comprehension. |
| [Release candidate and dependency checks](improvement-roadmap-handoff.md#priority-3-integration) | `codex/priority-3` | 14 Dec 2026 · Verified locally. Recheck the candidate and live checks before any release decision. |
| [Product discovery](product-planning-handoff.md) | Shared checkout | Planning prompt for choosing an experiment from household evidence. |
| [Architecture refactor](architecture-refactor-handoff.md) | Shared checkout | 13 Dec 2026 · All 13 steps completed locally. Consult for design decisions and regression coverage. |

The [15 December Ask Chef planning note](next-chat-planning-handoff.md)
preserves the earlier comparison. For the later implementation run
`node docs/map/_tools/check-ask-chef.mjs` here to find the cooking checkout
and check for drift. The earlier handoff's publication decision stays with the user.

## Check before resuming

1. Find the named branch with `git worktree list`. In the target checkout, check
   `git status --short --branch -uall` and `git rev-parse HEAD`. If a local note
   or checkout is missing, report the gap before assuming another branch is equivalent.
2. Compare the actual files, including new ones, with the linked evidence. An
   identical commit can have different uncommitted code. Recheck a recorded
   fingerprint when available. Flag stale results explicitly.
3. Follow the current request. An earlier prompt or release checkpoint does
   not authorize new edits, model calls or publication.

## Handoff template

Update the existing note for the thread when possible. Link the current note
from its row above and mark superseded notes as historical. Keep private
reports, machine-specific paths and household details out of shared changes.
Copy this block into a handoff and replace the bracketed text.

```md
# [Task] · [date] · [planned, in progress, blocked or complete]

> I want to [next action] in [checkout or branch]. Preserve [specific work].
> Stop at [decision or verification boundary].

## Checkout
[Worktree, branch, base SHA, relevant modified and untracked files, fingerprint if available.]

## Current state
[What changed, what was decided and why. Link to the code or earlier decision.]

## Evidence
[Commands, environment, results with counts, failures, skips and evidence location.
Separate synthetic checks, real observations and untested assumptions.]

## Remaining work
[First unresolved case, next check, expected result and any outstanding approval.]
```
