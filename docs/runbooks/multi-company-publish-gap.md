# Design note: the "one batch per company" publish gap

**Status:** paper-only design note written 14 Dec 2026; **update 22 Dec 2026 below** records what is now
merged on `main` at `e72479a`. Nothing in `srv/`, `db/`, `load/`, `test/` or `app/` was changed by this
note.
**Written by:** Claude Code (Sonnet 5.5, effort high), 2026-12-14, against `main` at `45d6746`.
**Why it exists:** the runbook work (PR #87) noticed that step 3.4 plans "one batch per company", but
the publish design lets only one load be live per measure. This note says what that means, what to do
about it, and which tests would prove the fix.

## Update 22 Dec 2026 (main `e72479a`)

- **R1 is implemented on `main`.** `publishMeasure` in `srv/publish.ts` refuses a version that drops a
  live company or month group, names the groups only (never amounts) and leaves the live version
  unchanged (`dropped`, `publishMeasure`). T1–T7 and T9 are now real tests in
  `test/multi-company-publish.test.js`; T3 and T4 fail on the old code.
- **The loader code now exists on `main`:** `load/loader.ts`, `load/plan.ts`, `load/run-now.ts`,
  `load/task.ts`, `load/rebuild.ts`, `srv/run-service.*`, with `test/loader.test.js` and
  `test/run-now.test.js`. **T8 is still `todo`** (`test/multi-company-publish.test.js:148-152`): the
  integration test that one run writes one load for all companies and a company that did not report
  blocks staging still has to be written.
- **The proposed Option A decision line (section 7) is not in `docs/decisions.md` at `e72479a`.**
  R2/R4 nightly behaviour and a production full-scope load are not evidenced. The rest of this note
  keeps its 14 Dec evidence and wording (file/line references are to `45d6746`); read it as history
  plus the still-open T8 and decision points.

## 1. The gap in one paragraph

A **load** is one `jod.raw.Loads` row. A **version** is one load, staged for one measure. A measure has
exactly one **live pointer**. So if the plan loads company A, then company B, as two loads, publishing B moves
the pointer to B's version and A disappears from every screen and export. Nothing fails and nothing is
deleted: A is simply "not published" again.

I confirmed this on synthetic data (a throwaway script, not committed; two single-company loads built from
the `invoiced` scenario, each reduced to one company by deleting the other company's CORE rows, each with its own correct control totals):

| Step | Version | Status | Live version | Companies visible | `liveVersion(S001, S002)` says |
|---|---|---|---|---|---|
| Stage and publish S001 only | 1 | checked | 1 | S001 (4 lines) | published S001, missing S002 |
| Stage and publish S002 only | 2 | checked | 2 | S002 (1 line) | published S002, **missing S001** |

By the code (`srv/publish.ts:107-115`; I did not run it), rolling back from version 2 goes to version 1, which shows S001 and hides S002. No setting reaches both.

## 2. Evidence (file and line, at `45d6746`)

| # | What the code does | Where |
|---|---|---|
| E1 | A load has `load_id`, `source`, `client` and a timestamp. **No company column.** A load can hold any number of companies. | `db/raw.cds:9-14` |
| E2 | The synthetic loader makes one `load_id` for the whole scenario. | `load/synthetic.ts:44-66` |
| E3 | `Versions` is keyed by measure and version, and unique on `[measure, load_id]`: **one version holds exactly one load**. | `db/mart.cds:8-16` |
| E4 | `ControlTotals` is keyed by company, month, basis and currency. So one version **can** hold many companies and many months. | `db/mart.cds:19-28` |
| E5 | `Active` is keyed by `measure` only: **one live version per measure**, plus one `previous`. | `db/mart.cds:31-36` |
| E6 | Every MART view joins `Versions` on `load_id`, so a screen sees only rows of the live load. 12 files, 21 joins. | `db/mart.cds:38-43`, `db/mart-*.cds` |
| E7 | Staging numbers versions per measure and refuses to stage the same load twice. | `srv/publish.ts:53-54`, `:62-63` |
| E8 | Publishing moves the single pointer to a newer version. Older versions are refused; rollback goes one step back. | `srv/publish.ts:91-115` |
| E9 | The reader already knows which companies a version holds (from its `ControlTotals`) and reports the rest as `missing`. So a version holding only some companies is already a supported shape. | `srv/summary.ts:12-26` |
| E10 | Reads take the decimals and company names from the **one** live load. | `srv/summary.ts:57`, `srv/export.ts:185-188`, `srv/fiscal-service.ts:37,67`, `srv/invoiced-service.ts:22`, `srv/companies-service.ts:12-16` |
| E11 | The screens and export carry one version integer per measure (`expected_version`, 409 on change). Screens are final, so that contract must not change. | `srv/export.ts:159-172`, `srv/summary.ts:29-34` |
| E12 | None of the publish tests I read publishes two loads that cover different companies or months; they publish the same scenario twice, or a replacement of the same scope. | `test/publish.test.js:42-182` |

**Where the plan says it:**

| Step | Text | Line |
|---|---|---|
| 3.3 | Nightly run: staged batch, control totals, publish only after reconciliation, **re-load window for late postings** | `docs/build-plan.md:171` |
| 3.4 | First bounded QAS load: all company codes, **one batch per company**, one closed month, staged and not visible | `docs/build-plan.md:172` |
| 3.9 | Widen in controlled batches to the rest of FY 2025; each batch reconciled before it is published | `docs/build-plan.md:177` |
| 7.3 | C1 first look is "all company codes, one month" in one Finance check | `docs/build-plan.md:335` |
| 1.5 | One active pointer; failed batch never goes live; rollback deletes nothing | `docs/build-plan.md:143` |
| Decisions | 6 (RAW kept per load), 18 (all company codes), 19 (FY 2025 only) | `docs/decisions.md` |

## 3. The gap is wider than "per company"

The same mechanism hits any plan where a later load covers **less** than the live one:

| Plan text | What goes wrong with one-load-one-pointer |
|---|---|
| 3.4 one batch per company | The second company replaces the first |
| 3.9 widen in controlled batches (by month or company) | Batch 2 replaces batch 1 unless it contains batch 1 |
| 3.3 re-load window for late postings | A window-only load would replace the whole year with the window |

So the real question is: **what does a load contain?** The recommendation below answers it once for all three.

## 4. Options

| | Option | What changes | For | Against |
|---|---|---|---|---|
| **A** | **One load holds the whole published scope.** Per-company bounded statements still run, but all write into one `load_id`. Each wider step is a new full load; a nightly load is the full scope. | Rules and tests only. No schema, view or screen change. | Smallest change. One consistent SAP cut-off for every company on screen, so the card label stays true (1.10). Matches C1 (all companies in one check). Fully reuses E3-E11. | One failing company fails the whole version, so last good stays live for all. SAP read grows with scope each night (size unknown until 3.7). Nothing today stops a narrower load replacing a wider one. |
| B | Live pointer per company (`Active` keyed by measure and company) | `Active`, `Versions`, 12 view files, all publish and read code, export, UI version contract | Companies publish and roll back independently | Breaks the single version integer on screens and export (E11), which is final. Mixed cut-offs inside "All my companies". Largest change. |
| C | Composite version: many per-company loads under one version number (new members table) | New `PublicationMembers`, 21 view joins, stage and publish, every `live.load_id` consumer (E10) | Keeps one integer and allows per-company loads | Large; per-company decimals and names need a rule; cross-company measures (supplier classes, fiscal calendars) must be proven company-independent. Mixed cut-offs again. |
| D | Copy forward: the new load clones unchanged rows from the live load, then adds or replaces a slice | Loader and RAW copy logic; no view change | Cheap on SAP: only the new slice is read | Cloned rows are not re-checked against SAP in that load. RAW size grows with every load (decision 6, kept per load). More code than A. |

## 5. Recommendation

**Choose A now. Keep D as the named fallback, decided by the 3.7 measurement. Reject B and C.**

Reasons, in order:
1. **The screens are final** and show one version number per measure (E11). B and C change what that number means.
2. **One cut-off per view.** With A, "All companies I can access" is one snapshot of SAP. With B and C, two companies in one total could be from different nights.
3. **The reader already copes** with a version that does not hold every company (E9), and the control totals are already per company and month (E4). A is a rule about what a load contains, not new machinery.
4. **Cost is unknown, not high.** FY 2025 only (decision 19). Step 3.7 measures time, volume and HANA size on the first real load. If a full-scope nightly read is too slow, move to D then, with numbers.

What A needs from Codex Backend, in plain terms:

| # | Change | Kind |
|---|---|---|
| R1 | **Coverage guard at publish:** `publishMeasure` refuses a version that lacks any company and month group the live version holds. The message names the groups, never amounts (same style as `differences` in `srv/publish.ts:30-41`). The last good version stays live. | Small code change in `srv/publish.ts` |
| R2 | **Loader contract (3.2):** all per-company statements of one run write one `load_id`. A run where any in-scope company did not report is not staged. | Rule for the loader, tested when it exists |
| R3 | **Wording:** read 3.4 and 3.9 as "one bounded SAP statement per company, one load per step, each step contains everything published so far". | Docs and one decision line (section 7) |
| R4 | **Failure handling in 3.3:** one failing company fails the night; the previous full-scope version stays live for everyone, and the missed-run alert names the company. | Behaviour to confirm in the nightly design |

R1 is the safety net: without it, A relies on every future caller remembering to load the full scope.

**Revisit (move to D) if** the 3.7 measurement shows a full-scope load does not fit the nightly window, or
Finance needs to publish one company while another is still failing. I have not seen either; both depend on
real volumes that do not exist yet.

## 6. Tests Codex Backend would need

AGENTS.md: a regression test must fail on the old code. Rows marked "pins" pass today and fix current behaviour
so a later change cannot alter it silently.

| # | Test (suggested name) | Setup | Expected | Fails on old code? |
|---|---|---|---|---|
| T1 | `a later single-company load replaces the live scope` (pins) | Two loads from the same scenario, each reduced to one company by a scenario folder or by removing the other company's CORE rows; each staged with its own correct totals; publish 1 then 2 | After 2: only the second company visible, first reported as `missing` | No (pins E5) |
| T2 | `a full-scope load shows every company` | One load with both companies, totals for both, publish | `liveVersion` for both returns both as published, none missing, one `load_id` | No |
| T3 | `publish refuses a version that drops a published company` | Publish a two-company version, then stage a checked one-company version | `publishMeasure` rejects; message names the dropped group(s), no amounts; active version unchanged | **Yes** (today it publishes) |
| T4 | `publish refuses a version that drops a month` | As T3, but the new version holds both companies and fewer months | Same | **Yes** |
| T5 | `a widening load that contains the old scope publishes` | Live: S001 January. New: S001 and S002, January and February | Publishes; all four groups visible | No (guards against over-blocking from R1) |
| T6 | `one failing company fails the whole version and names only it` | Two-company load; one company's total is off by one minor unit | Status failed; problem text lists only that company's groups; previous version stays live | Partly covered by `test/publish.test.js:52-74`; add the two-company naming check |
| T7 | `rollback after a refused shrink leaves the live pointer alone` | After T3's refusal, call rollback | Pointer unchanged apart from the normal one-step rule; nothing deleted | No |
| T8 | `loader writes one load for all companies` (when 3.2 exists) | Per-company statements in one run | One `Loads` row; every table row carries it; a company that did not report blocks staging | Yes, once the loader exists |
| T9 | `every measure's publish uses the guard` | Run T3 through each `*-publish.ts` wrapper (10 files) plus Invoiced and Committed in `srv/publish.ts` | Same refusal | **Yes** |

Two details for the guard (R1) that need a call from Codex Backend:
- **Which keys to compare.** Company and month is my suggestion; `ControlTotals` carries both (E4). Measures that
  report zero-line groups on purpose, like Committed's coverage rows (`srv/publish.ts:156-160`), already keep them
  in totals. I did not check every measure's staging for the same habit, so T9 will show where it differs.
- **Intended shrink.** A company really leaving scope is not a bug. This note adds no override: that would be a
  rule change for the owner. Until then the way out is a code-reviewed change, not a flag.

## 7. Open points

| Point | Who | Blocks? |
|---|---|---|
| Is "one batch per company" in 3.4 meant as one SAP statement per company (A), or as separately published batches? | Owner confirms; proposed decision line below | No: A works whichever the answer, B and C would need a new plan |
| Does Finance need to publish one company while another fails? | Finance (C1 check) | No: revisit trigger in section 5 |
| Are all measures company-independent (needed only for C)? | Not checked; only relevant if C is chosen | No |
| Volume and nightly window | Step 3.7 measurement | No |

**Proposed decision line (for `docs/decisions.md`, owner-only table; I did not edit it):**
"One load, one version per measure: a load holds everything published so far, with one bounded SAP statement
per company; publishing refuses a version that drops a published company or month."

## 8. What I did not do

- No code, test, schema, workflow or screen file was edited, and branch `codex/screen-shell` was not touched.
- No SAP, BTP, credential or real-data access. The only run was the synthetic script in section 1, and its
  output was counts of lines per company.
- The note does not change `docs/build-plan.md` wording; R3 proposes it.
