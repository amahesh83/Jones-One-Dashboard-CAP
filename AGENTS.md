# Working rules for Claude Code, Codex and OpenCode

All three tools read this file (`CLAUDE.md` points here). These are the only process rules;
`README.md` holds the product rules.

## Look in the old project first

Before asking the owner, or calling something unknown, search the previous project's docs (read
only): <https://github.com/amahesh83/Jones-Procurement-Dashboard/tree/main/docs>, commit `0446c82`.
A local clone is an equivalent source: `%USERPROFILE%\Documents\Codex\projects\Jones IT Procurement
Dashboard`. It holds earlier answers, decisions and SAP discoveries. For current decisions, this
file, `README.md` and `docs/decisions.md` win. For SAP tables and fields, check
`docs/field-evidence.md` first and add what you find there. Ask the owner only when none of them
has the answer.

## Roles

- **Owner** (Mahesh): decides, and alone does anything under "Owner only".
- **Builder**: whichever tool is free. Builds one small PR on its own branch, in its own
  worktree. Branch prefix names the tool: `claude/`, `codex/`, `opencode/`.
- **Reviewer**: a **model different from the builder's**; the same tool is fine. The same
  model never reviews its own work, even when run through another tool. The PR
  description names the builder's tool and model; the review comment names the reviewer's.
- **Merger**: the reviewer that approved, once the merge conditions below hold.

| Tool | Developer | Reviewer |
|---|---|---|
| Claude Code | `claude-sonnet-5-5`, effort high | `claude-opus-5-5`, effort medium |
| Codex | `gpt-6-luna`, `model_reasoning_effort` high | `gpt-6.2-sol`, `model_reasoning_effort` medium |
| OpenCode | `opencode-go/deepseek-v4.1-flash`, `#high` variant | `opencode-go/glm-5.3`, `#high` variant |

- Whoever has usage and availability takes the work.
- Run the model and effort listed for your role. If the model you are running does not
  match, stop and tell the owner before building or reviewing.

## Pull requests

- One purpose per PR, about 400 lines or less. A new finding during review becomes a new PR.
- Before starting, check open PRs and branches so two tools never work on the same files.
- The PR description states: builder tool and model, what changed, what was run and the result,
  SAP evidence used, and anything owner-only.
- The reviewer checks out the exact head, runs the tests, and posts one comment starting
  `VERDICT: APPROVE | APPROVE WITH MINORS | CHANGES REQUIRED @ <full head SHA>`, with the
  reviewer's tool and model and what was run. A verdict without a test run does not count.
- Findings: `BLOCKER` (wrong numbers, data leak, SAP write, secret), `MAJOR` (missing pitfall
  test, unbounded query, scope or accessibility failure), `MINOR` (at most five style items),
  `QUESTION`. Fixes are made by the builder; the reviewer re-checks each one.

## Merging

The approving reviewer merges when **all** of these hold at the moment of merging:

1. The latest verdict is `APPROVE` at the PR's current full head SHA (after `APPROVE WITH
   MINORS`, the minors are fixed and re-approved at the new head).
2. The required `verify` check is green on that head.
3. The PR touches nothing under "Owner only", and no owner question on it is open.

Merge with a merge commit pinned to the head: `gh pr merge <n> --merge --match-head-commit <sha>`.
Never squash, never force-push, never bypass branch protection. Ask the owner before closing a
PR or removing a feature, and list what the removal loses.

## Numbers

- A measure is built from its rule sheet in `docs/measures/`. Synthetic work may start before
  SAP field evidence exists; certification on real data needs it (`docs/field-evidence.md`).
- Every measure has parity cases in `parity/` that match the reference app exactly.
- A regression test must fail on the old code.

## SAP

- Follow `docs/sap-access.md`. The owner signs in; agents never see, store or type credentials.
- TST, QAS and DEV client 300 only. Display and read only. Every read bounded: 200 rows for
  routine checks, 500 at most, filtered by client and key. Bulk data only through the load job.
- Only metadata and aggregate counts go into the repository.

## Owner only (the owner merges these)

- Any SAP connection, or change to SAP access, users or permissions.
- Anything in the production subaccount: connection, deployment, users, roles.
- Real credentials and secrets.
- Changes to `AGENTS.md` merge rules, branch protection, CI triggers or permissions, or anything
  that weakens a safety rule or a required check.

Owner questions go in the PR or `docs/decisions.md`; other work carries on meanwhile.

## Status

Report status from a fresh read of GitHub, giving for each PR: pushed, CI on the head, reviewed
(verdict and head), merged.

## Not used in this project

No broker, coordinators, hand-off labels, mission boards, night runners, lane scaling,
self-hosted runners, per-PR review files, blueprint updates or numbered register IDs.
