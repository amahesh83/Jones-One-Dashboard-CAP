# Production go-live pack: start here

Paper work only. **Nothing here was run.** No agent deploys to, connects to or loads from production
(`AGENTS.md`, "Owner only"). Every value is a placeholder: no real host, id, user, password or key is
written anywhere in this pack. State read from `main` at `fc59c08` (14 Dec 2026); re-read `main`
before you rely on any "state" column.

| Part | File | Use it to |
|---|---|---|
| 1 | this file | See the whole route, who does what, the open decisions and the gaps found |
| 2 | [`production-prerequisites.md`](production-prerequisites.md) | Prepare the production subaccount, space, HANA, sign-in, roles and the `prd.mtaext` values |
| 3 | [`production-deploy-and-rollback.md`](production-deploy-and-rollback.md) | Build, deploy, smoke test, record the release, and go back |
| 4 | [`production-data-cutover.md`](production-data-cutover.md) | Load production data safely, and pass the real-data and privacy gate |
| 5 | [`production-go-no-go-checklist.md`](production-go-no-go-checklist.md) | Decide go or no-go with evidence, and sign |

Related, already on `main`: [`jod-dev-deploy-2026-12-14.md`](jod-dev-deploy-2026-12-14.md) (the test
deploy this pack copies), [`dp-agent-readiness.md`](dp-agent-readiness.md), [`nightly-run-gaps.md`](nightly-run-gaps.md),
[`first-month-reconciliation.md`](first-month-reconciliation.md), `setup/README.md` (database rollback rule),
`deploy/prd.mtaext.example`, build plan phases 8 and 9 (steps 9.1 to 9.8) and gates G8 to G10.

## The route in one table

Test first, always. The same archive goes to test and to production, unchanged (build plan 9.1).

| # | Stage | Build plan | Who | Pack part |
|---|---|---|---|---|
| 1 | Decide the open items below | 0.8, 0.10, 0.12, 0.14 | Owner | 1 |
| 2 | Production subaccount, space `jod-prd`, entitlements, HANA Cloud instance | 0.2, 0.13 | Owner, BTP admin | 2 |
| 3 | Sign-in trust, Conditional Access, role collections | 0.4, 2.4, 2.5 | BTP/identity admin, owner | 2 |
| 4 | All checks on the test build pass: security, accessibility, performance, DPIA, recovery drill, UAT | 8.1 to 8.7 | Reviewer, owner, users | 5 |
| 5 | PRD field evidence recorded | 9.2 | Owner | 4 |
| 6 | Deploy the release candidate unchanged to `jod-prd`, **no data, no users** | 9.1 | Owner | 3 |
| 7 | Smoke test the empty app | 9.1 | Owner | 3 |
| 8 | DP Agent on a managed server, PRD read-only user, bounded probes | 0.13 | Owner, Basis | 4 |
| 9 | Load, reconcile, publish, one measure at a time | 9.3 | Owner, Finance | 4 |
| 10 | Launch checks, one complete scheduled load | 9.4 (gate G9) | Reviewer, owner | 5 |
| 11 | Go-live: release-1 users get access | 9.5 | Owner | 5 |
| 12 | Hypercare, two weeks | 9.6 | Agents, owner | 5 |

## Rules that never bend (copied from `AGENTS.md`, `docs/sap-access.md`, decisions 2, 5, 14, 19, 26)

| Rule | What it means here |
|---|---|
| Production is owner-only | An agent never deploys, connects, creates users or roles, or loads in `jod-prd`. Agents write and review paper and code; the owner runs production |
| No credentials in git, chat or this pack | The owner types passwords into the system's own screens. `deploy/prd.mtaext` stays on the owner's machine (git ignores `*.mtaext`) |
| Read only, batch only | The SAP side is read through the DP Agent in batches. No write to SAP, no real-time replication, no trigger on ECC (decision 5) |
| Real data waits for the privacy gate | No production row is loaded before the real-data rules (0.10) are recorded and the DPIA is approved (8.4) |
| Names stay hidden | Supplier and company names are visible to admins only until UAT (decision 14) |
| Only the two named admins read the whole audit trail | Decision 26. The names go into `jod.admins` |
| Company network or managed device only | Enforced by Entra Conditional Access, confirmed with the security team (decision 14, risk R15) |
| Same archive, no rebuild for production | A rebuilt archive is a different release and needs its own checks |

## Decisions the owner must make before go-live

Nothing here was decided by this pack. Each row says what is needed and a suggested answer.

| # | Question | Why it matters | Suggested answer (not a decision) |
|---|---|---|---|
| O1 | **How much history goes into production?** Decision 19 says strictly fiscal year 2025 and replaces decision 15. The loader benchmark also priced a full 2012 to 2026 load at about 5.4 hours (range 5 to 8, QAS, estimated). They do not agree | A 2027 go-live on FY2025 only shows no current-year figures. A wider window needs decision 19 replaced on `main` | Decide the window in writing. See "History window" in part 4. If you keep FY2025 for the first load, add the nightly recent-window delta so the figures are current |
| O2 | Is the production HANA Cloud instance **its own** instance? Decision 21 only covers test, which shares `vob-hana-dev` with Jones Vendor Onboarding | Instance recovery rewinds every app on it (`setup/README.md`). Sizing and the allowed-connections list depend on it | Own instance, or an agreed written arrangement with the other app's owner |
| O3 | Who are the two named admins, and what exact sign-in id does the identity provider give for each? | `jod.admins` is read as a list of ids. A wrong format means nobody can be made admin | Read the id from the 403 message of a test sign-in on `jod-dev` (it names the user), then copy that format |
| O4 | Which role system is the real gate: the `JOD_*` role collections in the cockpit, or the app's own access table? | See gap GP1: in production the app ignores the token's roles | Treat the access table as the gate; keep role collections aligned. Confirm on `jod-dev` first |
| O5 | Support model, UAT owners and hypercare cover (0.12) | Someone must be named to take the alert | Name them before 8.5 |
| O6 | Alert channel (0.19): mail or Teams | There is no alert today (gap GP5) | Mail first |
| O7 | Cut-over window with Basis, outside SAP's batch window | The load reads QAS or PRD tables for hours | Agree a window and a stop time |
| O8 | Who accepts the open dependency advisory on `ws` inside `@sap/approuter` | Known open owner item; not fixed by this pack | Fix by upgrade if one exists, or accept in writing |

## Gaps found while writing this pack

These are facts read from `main` at `fc59c08`, not guesses, but a branch or PR not yet merged may close
some of them. Check the PR list before acting. None is changed by this PR.

| # | Gap | Evidence | Who closes it | Blocks go-live? |
|---|---|---|---|---|
| GP1 | **No way to create the first admin** (**update 14 Dec: built in PR #118, issue 116, decision 29; closed once merged and deployed**). In production the app forces "table" mode: a person with no row in `jod.access.AppUsers` has no role at all, whatever the token says. Only an enabled admin may add users, and `srv/access-admin.ts` says "the very first admin is not created here: it comes from the deployment's seed data". There is no seed data in `db/` and no step in any runbook that inserts it | `srv/access.ts` (`accessMode`, `roleOf`), `srv/access-admin.ts` lines 1 to 3 and 49 to 51, no `db/data/` folder. On `jod-dev` the owner signed in and got 403, which is what this predicts | Codex Backend (if a seed or bootstrap is wanted in code), or the owner by a one-off row insert (see part 3, "First admin") | **Yes.** Without it nobody can use production |
| GP2 | The earlier test record asks the owner to assign a role collection so the 403 goes away. By the same code, that does not give access in table mode; the missing table row does | `srv/access.ts`. Not yet tried on `jod-dev` | Owner, one test on `jod-dev` | No, but it changes what the owner does on go-live day |
| GP3 | The deployed build does not serve the screens at `/` | `jod-dev-deploy-2026-12-14.md`, "Sign-in result" | Codex V2 (screens) | **Yes** |
| GP4 | The SAP loader (3.2) and the nightly run (3.3) are not built. Nothing loads, checks or publishes by itself, and no screen or service calls publish or rollback | `nightly-run-gaps.md`; `load/` holds only the synthetic loader | Codex Backend | **Yes** |
| GP5 | No alert and no health check exists: no alert on a failed deploy, a failed or missed load, or a sign-in error (2.6, 7.6, 0.19) | `nightly-run-gaps.md`, row "Alerts: None"; no health route in `srv/` | Agents (code), owner (channel) | **Yes** (gate G9 asks for alerts) |
| GP6 | One published version holds one load, so a load per company cannot all be live. **Part answered:** option A is on `main` (PR #91): a publish that drops a live company or month is refused, and one load must hold everything published so far. What is still open is the loader that builds such a load (3.2) | `multi-company-publish-gap.md`; `test/multi-company-publish.test.js` (the loader test is a todo); `first-month-reconciliation.md` "Warning" is older than PR #91 | Codex Backend (3.2) | **Yes** for the all-company load, until the loader test passes |
| GP7 | The DP Agent runs on a laptop and the shared instance allows all IP addresses (deviations D1, D2, D3, D4, D5) | `dp-agent-readiness.md` | Owner, Basis | **Yes** for any production read |
| GP8 | Recovery is written down (`setup/README.md`) but never drilled | Build plan 8.6 | BTP admin, agents | **Yes** (gate G8) |
| GP9 | The read of each raw table in the build step is "whole"; size it for production volume | `nightly-run-gaps.md` row "Bounded statements" | Codex Backend | Check at 8.3 |

## What an agent may and may not do with this pack

| Agent may | Agent may not |
|---|---|
| Keep the pack current from `main`, fix wording, add evidence the owner pastes back (counts, pass or fail, timings) | Run any step in the production subaccount or against PRD |
| Review the owner's recorded evidence | Create `deploy/prd.mtaext`, enter any id into it, or read it |
| Open PRs that change this pack | Edit `mta.yaml`, `xs-security.json`, `approuter/xs-app.json`, `app/dashboard/**`, `srv/`, `db/` or `load/` through this pack's PR |
