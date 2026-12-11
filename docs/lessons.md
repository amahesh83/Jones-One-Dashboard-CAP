# What we carry into the CAP project, and what we leave behind

Draft for owner and Codex agreement, 2026-12-11. Drawn from a read-only review of this repository:
`docs/reviews` (76 files), the CI lessons, the decision register, the ADRs, the code, and git
history. Counts are greps and line counts, not audited figures.

## 1. The project in numbers

| | |
|---|---|
| Period | 2026-10-23 to 2026-12-01, about six weeks |
| Commits | 3,138, of which about 1,354 touch product code; 439 fix commits, 20 reverts |
| Product code | Backend Python 28.7k lines, datastore Python and SQL 37k, frontend 12.4k |
| Tests | 45k lines of Python tests, 75 database check scripts, 38 SQL test files, 33 Playwright specs |
| Agent and process tooling | `ops/` 21.7k lines, `scripts/` 19.6k lines |
| Documentation | 232 files, about 40k lines, 1,427 commits |

**Main lesson: as much effort went into coordinating agents and writing documents as into the
product.** The new project reverses that.

## 2. Mistakes and failures we must not repeat

### Wrong numbers (the worst class)

| What went wrong | Example | Rule for the new project |
|---|---|---|
| The brief was written from recalled SAP knowledge; at least six formulas were wrong before code existed (contracts counted as committed, returns positive, open commitment as committed minus invoiced, cleared treated as paid) | `docs/reviews/brief-critique.md` | Each measure gets a short rule sheet that is critiqued and checked against QAS metadata before it is built |
| A mixed PO and non-PO invoice was counted wholly under one origin | PR #109 | Classify per line, never per document; parity case required |
| "Today" taken from the server clock, not the workspace time zone | PR #103, #104 | One business-date function, tested across time zones |
| A row cap truncated an aggregate, dropping the oldest items | PR #103 | Caps apply to row lists only, never to totals |
| SAP metadata recalled, not read | brief, data dictionary | No table or field enters code without QAS or TST evidence |

### Security and safety

- A probe sent `CREATE COLUMN TABLE` to the SAP schema (PR #137, #138). **The new project has no
  code path that can write to SAP, enforced by a read-only SAP user.**
- SAP-derived rows were labelled as owner uploads, which could open a test sign-in workspace to
  extracted data (PR #304). **Provenance is set by the load job, never by a caller.**
- Row security was "tested" only with fake connections; an insert policy was missing (PR #304,
  #22). **Security tests run against real HANA with a non-admin user.**
- Merge guards that failed open let a broken change merge (PR #369). **Use GitHub branch
  protection, not home-made merge tools.**

### Engineering

- **Tests that could not fail** (11 reviews, for example PR #33, #12). Every rule test is shown
  failing first.
- **Lock and concurrency defects repeated** after being ruled on (PR #14, then #42, #85).
  Publication uses one well-tested pattern, written once.
- **Migration number collisions** (22 renumber commits). CAP's HDI deploys the model as a whole,
  so there are no numbered migrations to collide.
- **Four ways to load data** (HTTP bridge, socket pair, CLI, extract) and two copies of the
  classification rules (first-run path and mirror replay). One load path in the new project.
- **Dead code** with no production caller (for example `allocation_overview`, `creator_overview`,
  `timing_overview`, `dpc_recon`, the upload bridge and client). Delete code nothing calls.
- **Corporate certificate (Zscaler)** broke `npm ci` in Docker, and PowerShell added a byte-order
  mark that broke text matching. Keep the certificate helper and write files as UTF-8 without BOM.

### Process

| What happened | Cost | Decision |
|---|---|---|
| Hand-off broker, two coordinators, publisher, merger, supervisor, lane autoscaling rules, mission control, night runners | About 13k lines; rules written before the code existed; frequent stalls | **Drop all of it** |
| Self-hosted CI on the owner's laptop with 6 to 10 lanes | Queues of hours, hung jobs, the laptop in the delivery path | **Drop.** GitHub-hosted runners with a spending limit |
| Blueprint HTML updated in every PR | About 300 commits, repeated failures | **Drop.** Draw a diagram at the end of each phase |
| One review file committed per PR | 76 files nobody rereads | **Drop.** Review lives in the PR |
| Decision register with provisional IDs | 422 lines, 235 KB, too big to read | **Replace** with a one-line-per-decision list, about 30 entries |
| Owner-gated findings stopping whole PRs | Weeks lost (licence topic) | Owner questions are listed, and other work carries on |
| PRs that grew during review (PR #662) | Many rounds | One purpose per PR; new findings become new PRs |
| Reviews run without a shell | Verdicts from reading only | The reviewer must run the tests |
| A PR closed without asking the owner (#662), a screen retired with features lost (#770) | Rework | Ask before closing; list what a removal loses |

## 3. What worked and comes with us

1. **Critique the spec before building.** It caught the biggest wrong-number errors.
2. **A failing test as evidence of a defect** (`review/PR-109-evidence`).
3. **Independent review at the exact head commit before merge**, by a different session from the
   builder, with green CI. Merge commits only, pinned to the full SHA.
4. **Synthetic data first, then bounded real reads.**
5. **Publication model:** build a candidate, check control totals by company code, period and
   currency, then move one active-version pointer. A mismatch publishes nothing.
6. **Owner-run SAP access**: agents never see credentials, reads are bounded (200 rows routine,
   500 maximum), metadata only in the repository, no business data committed.
7. **"Unknown is never shown as zero."**
8. **Plain-English UX standard (A20)**, accessibility checks with axe.
9. **Status from a fresh GitHub read**, with pushed, CI, reviewed and merged kept separate.
10. **Small owner scripts** that double-click: set up a computer, start the app, run tests,
    clone, sync repos, worktrees, certificate set-up.

## 4. SAP and business knowledge to import

### Measures

| Measure | State | Key rule |
|---|---|---|
| Invoiced | Built | Signed, net of tax, credits and reversals netted; per line PO or non-PO; document and local amounts kept |
| Committed | Built | PO document date; returns negated; deleted lines at consumed value; categories from Settings |
| Open commitment | Built | Per line: deleted, final invoice or no invoice expected gives 0; delivery complete gives received minus invoiced; else net minus invoiced; floored at 0 per line and basis, **then** returns negated (`docs/metric-definitions.md:89-91`, `tests/test_open_commitment.py:83-103`) |
| Received | Built | `BPMNG x NETPR / PEINH`, because Jones goods receipts are non-valuated (`EKBE VGABE=1` amounts were zero) |
| Ageing | Built | Buckets 0-30, 31-60, 61-90, 91+; 730-day look-back; workspace business date |
| Paid | Built, partly withheld | Payment posting amount only; reversal is minus on its own date; net-of-tax Paid withheld until components are verified |
| Down-payment chains | Built | Certified equals awaiting release plus released; custom `/SAPPCE/TDPC*` tables not verified |
| Supplier-class spend | Built | Six exclusive buckets that add back to Invoiced exactly |
| Lifecycle | Built | Three independent tables: delivery, invoice, payment |
| Delivery performance, invoice timeliness, PR backlog and cycle time, actual allocation, CAPEX/OPEX, contracts, converted currency | Open | Need data links or Finance decisions first |

Sources: `PROJECT_BRIEF.md` 3.4 and 5, `docs/metric-definitions.md` (this wins over the brief).

### SAP evidence

- **Verified on TST and QAS client 300:** keys and fields of `EKKO`, `EKPO`, `EKBE`, `RBKP`,
  `RSEG`, `RBCO`, `BKPF`, `BSIK`, `BSAK`; config `TBSL`, `T074U`, `T161`, `TTYP`, `TCURX`, `TCURF`,
  `T001`. Files: `docs/data-dictionary-tst-first-run.md`, `docs/data-dictionary-qas-po-pilot.md`.
- **Not evidence:** `docs/data-dictionary.md` is synthetic only.
- **Surprises:** `EKBE-DMBTR` currency comes from `T001-WAERS`; `RBCO-WRBTR` currency from the
  `RBKP` header; some `TCURX` rows look like test data; `LOEKZ` L and S meanings owner-confirmed
  only.
- **Still to verify:** `EKET` links, `BSIK/BSAK` clearing fields, `TCURR` rate types and
  `TFACT/FFACT` direction, the `/SAPPCE/TDPC*` tables.
- One conflict to settle: posting key 21 is confirmed in `TBSL` but `metric-definitions.md` still
  calls it unverified.

### Pitfall rules, each becoming a parity case

Client filter on every read; `TCURX` shift applied once; per-line conversion, half up, no
fallback rate; indirect rate divides; `TCURF` inverted date; account assignment split once with
remainder to the largest share (half-even, separate from half-up conversion); `SHKZG` H
subtracts; open commitment floors each line first, then negates returns; payment
reversal on its own date; down-payment reversal pairs cancel; special G/L lines never reach
Invoiced; `00000000` dates are empty; keys are text, never padded universally; other local
currencies excluded and counted; no total across currencies; unexpected `LOEKZ` values stop the
run; a zero amount is an amount.

Parity cases, in order (agreed with Codex):

1. **Invoiced money:** `canonical-invoice-ledger-v1.csv` and controls; `test_invoiced`,
   `test_first_run_non_po`, `test_first_run_local_currency`, `test_invoiced_receipt_attribution`
   (PO/non-PO overlap, tax, cross-period reversals, precision, missing or foreign-company links,
   each exclusion with a reason and a control count).
2. **Invoiced end to end:** `test_dashboard_publish`, `test_source_not_published`,
   `test_report_detail_api`, `test_report_export` (same totals and rows at the same version, access
   denied, unavailable distinct from zero, a failed load leaves the last good version visible).
3. **PO and allocation:** PO v2, account and schedule fixtures; `test_po_line_publish` (including
   unknown `LOEKZ` refusal, already tested at line 161), `test_committed`, `test_open_commitment`,
   `test_allocation`, `test_ageing`, `test_timing`, plus the PR #103 and #104 regressions.
4. **Paid and specialist rules:** payment fixtures; `test_paid`, `test_paid_rules`,
   `test_lifecycle`, `test_dpc_rules`; reporting-currency arithmetic offline only.

Check coverage for `00000000` dates and rate validity boundaries before adding new fixtures.

### Evidence and readiness

- Record evidence **per field and source**: system, client, and whether it proves existence,
  business meaning or reconciliation. TST and QAS covered different selections; QAS lists its own
  gaps. PR #693 corrected the `FAGLFLEXA` client field to `RCLNT`.
- "Built" above means **implemented on synthetic data**. Track three states per measure:
  synthetic implementation, verified source mapping, reconciled to SAP. Keep Paid
  classification, actual allocation, down-payment mapping and reporting conversion disabled until
  their evidence exists.
- **Currency:** start with document and local currency only. Reporting conversion stays off until
  rate types, direction and factors are verified (ADR-0028 flags a possible factor mismatch; the
  PO own-rate path divides for indirect rates, the reporting layer rejects negative rates).

### SAP access lessons

- **WebGUI:** fields need real keystrokes; the result grid cannot be scraped; use SE16N export.
- **GUI Scripting:** 32-bit only (`cscript`); attach with VBScript `GetObject("SAPGUI")`; restart
  SAP GUI after enabling; grid id `cntlRESULT_LIST`; slow (about 40 s for 25 rows), so checks only.
- **HANA read-only route** passed on TST: metadata read, full 2025 reload in about 11 minutes.
- **ABAP report** `ZJONES_PO_PILOT_EXTRACT` v6: read-only, syntax-checked in DEV, never run for a
  business extract.

## 5. Code: what carries over

| Part | Carry over? |
|---|---|
| Rule modules (`first_run_command`, `first_run_non_po`, `po_line_publish`, `paid_rules`, `dpc_rules`, `dashboard_publish`, `datastore/allocation`, `ageing`, `reporting_currency`, lifecycle and serving readers) | **As specification and tests**, rewritten in HANA SQL or TypeScript |
| Golden fixtures and control files | **Yes**, as the parity suite |
| Frontend design tokens (`styles.css`), formatting helpers, card definitions (`measures.ts`), report catalogue, `DataTable`, export, plain-English card messages | **Yes**, adapted to CAP's OData |
| Charts | Hand-written SVG today, not ECharts. Keep or replace: decide in the spike |
| Extract security scaffolding (`hana_extract_*`, `check_extract_*`, about 7k lines) | **Code no, safeguards yes:** source allow-list and bounds, immutable provenance, separate loader and reader rights, refusal of incomplete runs, an explicit disposable HANA test target. Their tests are rewritten |
| Upload transports, test sign-in, workbench, release transport, first-run duplication | **No** |
| PostgreSQL migrations and row-security SQL | **No**: the intent becomes CAP `@restrict` plus tests |

## 6. Starting kit for the new repository

**Keep**
- One `CLAUDE.md` and `AGENTS.md` of about 40 lines each: roles, owner-only stops (SAP access,
  production, credentials, safety weakening), never write to SAP, reviewer runs the tests, one
  independent exact-head review before merge.
- One-page brief, measure rule sheets, short decision list, generated data dictionary with a sync
  test, `sap-access-playbook.md`.
- ADRs only for real choices, one page each.
- CI on GitHub-hosted runners with a spending limit: lint, type-check, unit and parity tests on
  SQLite, a HANA test gate before release, a few Playwright journeys, docs-only skip,
  cancel-in-progress.
- Owner scripts: set up computer, start app, run tests, sync repos, worktrees, certificate.
- Agents: one critic (design), one reviewer, one worker for test runs. No other agent tooling.

**Drop**
Broker, coordinators, publisher and merger roles, claims, supervisor, mission control, night
runners, lane autoscaling, merge-preflight, self-hosted runners, blueprint rule, per-PR review
files, provisional register IDs, the template's coordinator machinery.

### Day-one repository (agreed with Codex)

- **Platform:** `db/`, `srv/`, `app/dashboard/`, `approuter/`, `mta.yaml`, `xs-security.json`,
  pinned packages and a lockfile.
- **Proof:** `load/` with a synthetic loader; `parity/` with the reference commit and exact
  expected results; hosted CI for lint, type-check, unit, build and smoke; a separately
  authorised synthetic HANA gate, including HDI schema upgrade and rollback tests.
- **Knowledge:** short brief, first measure sheet (Invoiced), field-evidence register, SAP access
  playbook, decision log, one shared rules file referenced by `AGENTS.md` and `CLAUDE.md`.
- **Left out:** live adapters, extracted data, old migrations, agent infrastructure, duplicate
  documentation. Keep the corporate certificate helper only if the new build needs it.

### Process (agreed with Codex)

*Superseded by decision 8 in `docs/decisions.md` and by `AGENTS.md`: a different model reviews
and, if it approves, merges.* Original agreement: one builder, one reviewer, the owner merges. Claude or Codex builds a small PR; the other runs
the tests and records its verdict against the full head SHA in the PR. Protected `main` requires
green checks and a fresh independent approval after any change. The owner merges that head and
keeps authority over SAP access and production.

## 7. Working rules for the new project

1. One purpose per PR, under about 400 lines, one review round where possible.
2. Synthetic work may start before ECC field evidence; a measure is certified on real data only
   with its rule sheet, parity cases and QAS field evidence.
3. A regression test must fail on the old code; new rule tests need not each be demonstrated
   failing.
4. Numbers in the new app must match this app on the same synthetic input before real data.
5. Owner questions never block unrelated work.
6. Delete code nothing calls.
7. Ask the owner before closing a PR or removing a feature.
