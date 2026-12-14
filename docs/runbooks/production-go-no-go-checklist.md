# Production go/no-go checklist (part 5 of the go-live pack)

The owner decides, on evidence. This is a paper checklist: it records, it does not approve. **Any open
"must" row is a no-go.** Build plan 9.4 and 9.5; gates G8 to G10.

**How to use it.** Copy this file's table into the owner's records for each decision meeting. Fill the
"Evidence" column with a link or a date and pass or fail. The repository copy stays a blank template; do not
commit a filled one that holds a name, an id or an amount.

**State column.** What the repository shows at `main` `fc59c08` (14 Dec 2026), read from the files named in
[`production-go-live-pack.md`](production-go-live-pack.md). It goes stale: re-read `main` and the open PRs
before the meeting. "Open" means no evidence found, not that nothing was done.

Key: **Must** = no-go if not satisfied. **Should** = go with a written, dated owner acceptance.

## A. Decisions

| # | Check | Level | State at `fc59c08` | Evidence |
|---|---|---|---|---|
| A1 | History window decided in writing (O1; decision 19 amended or kept) | Must | Open: decision 19 and the full-history estimate disagree | |
| A2 | Production HANA instance arrangement (own or shared; O2) | Must | Open | |
| A3 | Two named admins and their sign-in ids (O3) | Must | Open | |
| A4 | Role gate decided: access table is the gate, role collections aligned (O4) | Must | Open | |
| A5 | Support model, UAT owners, hypercare names (0.12, O5) | Must | Open | |
| A6 | Alert channel chosen (0.19, O6) | Must | Open | |
| A7 | Finance lead named and definitions signed (decision 17, 0.9, 0.16) | Must | Open | |
| A8 | Old-app timetable (L8): when the old app stops | Should | Open | |

## B. Platform

| # | Check | Level | State | Evidence |
|---|---|---|---|---|
| B1 | Production subaccount, space `jod-prd`, entitlements (P1, P2) | Must | Not done (owner) | |
| B2 | HANA Cloud instance running, mapped, backups on, narrow allow-list (P3, P4) | Must | Not done (owner) | |
| B3 | Test deploy of this exact release candidate passed smoke tests S1 to S17 | Must | The test deploy of 14 Dec worked (S1 to S4 shown); S5 to S17 not run | |
| B4 | `deploy/prd.mtaext` filled, local, no `REPLACE_ME` (P8) | Must | Not done (owner) | |
| B5 | Release record complete (part 3, section 7; 7.11) | Must | A one-off test record exists, not a per-release record | |
| B6 | Known dependency advisory (`ws` in `@sap/approuter`) fixed or accepted in writing (O8) | Should | Open owner item | |
| B7 | Node and tool versions match `.node-version` on the deploy machine | Should | Test used 24.22.2; repo pins 24.22.3 (no problem seen) | |

## C. Sign-in, access and privacy

| # | Check | Level | State | Evidence |
|---|---|---|---|---|
| C1 | Trust to the company identity provider; test sign-in works (0.4) | Must | Works on test | |
| C2 | Conditional Access refuses an outside device (R15, S13) | Must | Open | |
| C3 | First admins made at start-up from `jod.admins` and `jod.super_admins` (gap GP1, issue 116) | Must | Built in PR #118 (not yet on `main` when written); part 3, section 4 | |
| C4 | A person with no row, and a disabled person, are refused (S8, S9) | Must | Designed in `srv/access.ts`; not yet run on a production-like deploy | |
| C5 | Company scope holds on every read and export (S11) | Must | Built; run again on real data | |
| C6 | Names hidden from non-admins (S12, decision 14) | Must | Built; run again on real data | |
| C7 | Only the two named admins read the whole audit trail (decision 26) | Must | Built; confirm with the real admin ids | |
| C8 | Real-data handling rules recorded (0.10, R1) | Must | Open | |
| C9 | DPIA approved (8.4, R2) | Must | Open | |
| C10 | Security review by another model, no open blocker (8.1) | Must | Open | |
| C11 | No secret, id, host or password in git, chat or logs (smoke S16) | Must | Checked each PR; recheck at the release commit | |

## D. The app

| # | Check | Level | State | Evidence |
|---|---|---|---|---|
| D1 | Screens are served at `/` in the deployed build (S17, gap GP3) | Must | **Not served** on test; Codex V2 owns it | |
| D2 | `verify` green on the exact release commit | Must | Per PR | |
| D3 | Parity cases match the reference app for every measure | Must | Per measure PR | |
| D4 | Accessibility (WCAG AA, keyboard, Edge and Chrome) (8.2) | Must | Open | |
| D5 | Performance: p95 under 3 s at full volume and history; HANA size check (8.3) | Must | Open | |
| D6 | UAT signed by the five user groups, page by page (8.5) | Must | Open | |
| D7 | Release candidate re-checked (8.7) | Must | Open | |

## E. Data

| # | Check | Level | State | Evidence |
|---|---|---|---|---|
| E1 | PRD field evidence for every field used (9.2, G3) | Must | Open (owner runs the probes) | |
| E2 | Loader (3.2) built, reviewed, push-down proven, chunked as per part 4, section 4 | Must | **Not built** | |
| E3 | Nightly run (3.3): staged batch, control totals, publish only when checked, retry, missed-run, re-load window | Must | **Not built** (`nightly-run-gaps.md`) | |
| E4 | All measures publish together, all companies in one load (gap GP6) | Must | Guard on `main` (PR #91); the loader test is a todo until 3.2 | |
| E5 | PRD connection deviations D1 to D5 closed; managed DP Agent host | Must | Open (test shortcuts remain) | |
| E6 | Every loaded table's count equals SAP's for the same filter | Must | Proven for QAS FY2025 only | |
| E7 | Control totals match per company code and period | Must | Open | |
| E8 | Finance reconciled each measure against SAP, signed (3.5, G5) | Must | Open | |
| E9 | One complete scheduled production load, unattended (9.4) | Must | Open | |
| E10 | Pilot schema `JOD_PILOT` on the test instance dropped once the loader is live | Should | Open | |

## F. Operations

| # | Check | Level | State | Evidence |
|---|---|---|---|---|
| F1 | Alert on a failed deploy, a failed or missed load, a failed check, sign-in errors; each alert tested once (2.6, 7.6) | Must | **None exist** | |
| F2 | A health check or an equivalent way to see the app is up | Should | None found in `srv/` | |
| F3 | Data-quality board shows last good and failed loads and control totals (7.3) | Must | Blocked on 3.3 | |
| F4 | Technical-query access for technical and admin roles (7.10) | Should | Needs owner HANA step | |
| F5 | Runbook tested by someone who did not write it (G10, 9.7) | Must | Open | |
| F6 | On-call and escalation for the first two weeks (9.6) | Must | Open | |

## G. Rollback and recovery (ids RB1 to RB6)

| # | Check | Level | State | Evidence |
|---|---|---|---|---|
| RB1 | Compatible database changes: every change works with the previous app version, or has a tested undo (`setup/README.md`) | Must | Rule written; check the release's PRs | |
| RB2 | Previous archive kept and its checksum recorded (part 3, section 6) | Must | None before the first deploy | |
| RB3 | App rollback rehearsed on test (`-m jod-srv -m jod-approuter`) | Must | Open | |
| RB4 | Measure rollback rehearsed (`rollbackMeasure`, 7.5) | Must | Built; rehearse on a loaded test | |
| RB5 | Recovery drill on the test instance, restore time measured (8.6) | Must | Open | |
| RB6 | Production backup retention written down (part 2, section 3) | Must | Open | |

## H. The go-live day

| # | Check | Level | Evidence |
|---|---|---|---|
| H1 | Users informed of the time and the support route | Must | |
| H2 | Admins add release-1 users through the app: role, then companies; each person tested once (7.1) | Must | |
| H3 | First hour watched: sign-ins, errors, a load finishing | Must | |
| H4 | Old-app switch-off date agreed (L8) | Should | |

## Decision

| | |
|---|---|
| Count of open **Must** rows | |
| Count of **Should** rows accepted in writing | |
| Decision | Go / No-go |
| Date and time | |
| Owner (name and signature) | |
| Finance lead | |
| Reviewer (a model or person who did not build the release) | |

If the answer is **no-go**, write each open "Must" row and its next step and date in the owner's records.
Open the retry only after the row has evidence.
