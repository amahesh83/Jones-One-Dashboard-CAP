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
| Claude Code | `claude-sonnet-5-6`, effort high | `claude-opus-5-6`, effort medium |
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
- Every tool tests on its own machine first (lint, types, unit tests and the affected browser
  specs) and then pushes once, because GitHub minutes are limited.
- `verify` runs on every PR and stays the required check. The browser tests run in GitHub only
  on a PR with the `browser` label, or when started by hand
  (`gh workflow run browser.yml --ref main`). Only the reviewer adds the label: before a DEV
  version, or when a screen change needs it.

## Merging

The approving reviewer merges when **all** of these hold at the moment of merging:

1. The latest verdict is `APPROVE` at the PR's current full head SHA (after `APPROVE WITH
   MINORS`, the minors are fixed and re-approved at the new head).
   A verdict also carries over a plain catch-up: a new head that only merges `main` into the
   branch, where every file the merge changed ends up identical to `main`'s version and
   none of the PR's own changes moved. Verdicts at the earlier head then count at the new head
   (up to 8 such merges in a row). Any other change, even one line, needs a new verdict.
   The launcher checks this (`Get-CarriedShas`). By hand, for each merge in the chain (`<new>^1`
   is the old head, `<new>^2` is on `main`): no file is in both `git diff <new>^1 <new> --name-only`
   and `git diff <new>^2 <new> --name-only`, and every file in `git diff <new>^2...<new>^1
   --name-only` is still in the second list (so no change of the PR was dropped).
2. The required `verify` check is green on that head (it reruns on every catch-up).
3. The PR touches nothing under "Owner only", and no owner question on it is open.

Merge with a merge commit pinned to the head: `gh pr merge <n> --merge --match-head-commit <sha>`.
Never squash, never force-push, never bypass branch protection. Ask the owner before closing a
PR or removing a feature, and list what the removal loses.

A branch does not have to be up to date with `main` to merge (owner, 2026-12-22); catch up to
resolve a conflict.

**Auto-merge** is allowed (owner, 2026-12-22), as a way for the approving reviewer to merge.
GitHub requires no approvals on `main`, so auto-merge would merge an unreviewed PR as soon as
`verify` is green. Turn it on only after an independent `APPROVE` for that exact head, when
conditions 1 and 3 hold: `gh pr merge <n> --auto --merge --match-head-commit <sha>`.
A new commit does **not** turn auto-merge off when the pusher has write access, so whoever
pushes to a PR, a catch-up included, turns it off **first**: `gh pr merge <n> --disable-auto`.
Turn it off too if the verdict changes or an owner question opens.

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

## Units and the project manager

Three units work in parallel. Each has its own builder and reviewer from the table above, and builds,
reviews and merges its own PRs by the rules in this file.

| Unit | Does | From |
|---|---|---|
| Claude | The platform: publish, scope, export, audit, sign-in, roles, load, deploy files, admin | now |
| Codex | Wiring finished calculations into the app, and the report screens | now |
| OpenCode | Pure calculations and SAP evidence look-ups | 2026-12-17 |

- A unit edits only the paths its owner-given starting prompt assigns it. A change needed in another
  unit's files is asked for in a PR comment. Only one open PR at a time may touch `package.json`,
  `package-lock.json` or `docs/decisions.md`.
- Claim a step by opening a draft PR with your first commit. Skip any step that has an open PR.
- **No cross-checks** (owner, 2026-12-12). A PR is reviewed by its own unit's reviewer, and that
  `APPROVE` is enough, whatever files it touches. No unit reviews another unit's PR unless the owner
  asks for it on that PR; then both reviewers must approve before the merge.
- Keep going from `docs/build-plan.md`. While a PR waits for a review, start the next step in your lane.
  When your lane has nothing left, say so once in a PR comment and take free work only as listed in your prompt.
- The project manager is one session on a timer. It reads GitHub and the plan, finds stalled work
  (a PR waiting for a review or in conflict with `main`, a unit with nothing in progress, a missed hand-off),
  nudges the unit, and may run a missing review as a tracked job and post that reviewer's verdict
  unchanged. It tells the owner only about owner-only steps, decisions only the owner can make, and
  exhausted usage. It does not build, merge, or change the plan's scope.

## Not used in this project

No broker, hand-off labels, mission boards, lane scaling, self-hosted runners, per-PR review
files, blueprint updates or numbered register IDs. The project manager above is the only coordinator.
