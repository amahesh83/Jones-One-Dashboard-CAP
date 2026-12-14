# Delta loads for the nightly run: design, 14 Dec 2026

**What this is.** A paper design for how the nightly run (build plan 3.3) refreshes the app's copy of SAP
without re-reading everything, built on the loader (3.2) and its chunked design (`docs/qas-fy2025-source-counts-2026-12-14.md`
section 7). Nothing here touches `srv/`, `db/` or `load/`; those belong to Codex Backend. No SAP was read for this
note. Every SAP fact below carries one of these labels:

| Label | Meaning |
|---|---|
| **Measured** | In the 14 Dec pilot benchmark (PR 105) |
| **In repo** | Read from this repository today, with the file named |
| **Verified on QAS** | Read on QAS client 300 on 14 Dec 2026 through DB02 (SQL Editor, `SELECT` only). Metadata and aggregate counts only; no business row was displayed or kept. Section 10 lists each query |
| **Recalled, not verified** | My memory of standard SAP behaviour. Do not build on it until the probe named in section 10 has run |
| **Open** | Nobody knows yet, or the owner must decide |

## 1. Short answer

1. **One engine, two modes.** The loader works in slices: a table, a literal filter, and a rule for what the slice
   replaces. A full refresh and a delta are the same engine with a different slice list. Build 3.2 so that a slice
   list is the input and the delta comes almost for free.
2. **Three layers find what changed** (agreed 14 Dec), with two refinements from the numbers:
   - **Layer 1, recent window.** Re-read what was *entered* in the last N days (default 90, a setting). I key it
     on the **entry date** (`CPUDT`), not the posting date, so a document entered today with an old posting date is still caught.
   - **Layer 2, change-log headers.** `CDHDR` (never `CDPOS`) names old purchase orders that were edited; re-read those
     POs in full. Layer 2 alone is not enough, see section 4.
   - **Layer 3, control totals.** Company by month totals against SAP; re-read the slice that does not match.
   - **Refinement A:** tables that are cheap to read in full (about a minute or less) are simply re-read in full each
     night. Only three heavy families get delta logic: the document lines (`BSEG`, `FAGLFLEXA`), the PO family (`EKPO`, `EKKN`, `EKET`, `EKBE`) and the down-payment chain tables (`TDPC21`, `TDPC01`) (section 5). That is 88% of the load time and keeps the logic small.
   - **Refinement B:** the window is "since the last good run, plus a safety overlap", never shorter than the setting, so a missed night heals itself.
3. **The numbers do not favour a delta at today's scope.** Decision 19 limits history to FY 2025, which is a closed year.
   A full FY 2025 reload measured **38.5 min**. A delta is estimated at **about 10 to 30 minutes** (section 8), a modest gain.
   The delta pays off when more than one year is in scope: the cost of a delta depends on the window, not on how much history is held,
   while a full reload grows with every year (5.4 h estimated for 2012 to 2026).
   **Owner question Q1** (section 11): does the nightly in release 1 cover only FY 2025? If yes, I recommend the nightly ships as a
   **full FY 2025 refresh** first, with the delta switched on later by a setting. The slice engine is the same work either way.
4. **Biggest design fact from the repo:** a load is a complete snapshot (`load_id` is part of every RAW key; `buildInvoiced` and
   `stageMeasure` read one `load_id`). A delta therefore has to **produce a new complete load** by copying the last good one inside
   HANA and applying the changes, not append a partial load (section 3). This costs storage per night, which needs a retention rule (Q4).
5. **Four of the eight probes have now run on QAS** (section 10): the `CDHDR` client column is `MANDANT`, the change-log header carries purchase orders under `EINKBELEG`, and about 31% of POs that received a GR or invoice posting in Q4 2025 had no PO change document. That last result is why layer 2 alone is not enough. Everything still marked Recalled needs the open probes (P3, P6, P7, P8, and the block count of P5) before the build.

## 2. What changes in SAP, and who sees it

| What happens in SAP | What changes | Seen by layer |
|---|---|---|
| New document entered (invoice, GR, payment, FI document) | New rows, `CPUDT` today, `BUDAT` maybe old | 1 (entry date) |
| Old PO edited (price, quantity, account assignment, delete flag) | `EKKO`/`EKPO`/`EKKN`/`EKET` rows change in place, and `EKKN`/`EKET` rows can disappear | 2 (`CDHDR`), and 3 |
| GR or invoice posted against an old PO | New `EKBE` row; flags on the old `EKPO` (`ELIKZ`, `EREKZ`) change | 1 on `EKBE`, which then names the PO. **Verified in part on QAS (P2):** about 31% of POs with a new `EKBE` row in Q4 2025 had no PO change document in that quarter, so layer 2 misses them |
| Invoice or FI document reversed | The old header gets a reversal pointer (`STBLG`); a new document appears | 1 on the new document, then the **partner rule** (section 6) |
| Open vendor item cleared by a payment | Row leaves `BSIK`, appears in `BSAK` with a clearing date (`AUGDT`) | `BSIK` full refresh shows it left; section 6 |
| Clearing reset | Row leaves `BSAK`, returns to `BSIK` | `BSIK` full refresh shows it arrived; section 6 |
| Vendor renamed | `LFA1` changes | Full refresh of the vendors in scope (5 s) |
| Down-payment chain document added or reversed | `/SAPPCE/TDPC20`, `21`, `01` rows | `TDPC20` full refresh shows which chains changed (section 7) |
| Someone posts into a closed month | Late rows; old month totals move | 1, and 3 proves it |
| Rows physically deleted or archived | Rows vanish | Not seen by layer 1 or 2; layer 3 catches the count drop (section 6) |

## 3. How a delta fits the current model

**In repo.** `jod.raw.Loads` has one row per load; every RAW table has `load_id` in its key (`db/raw.cds`). CORE is built per `load_id`
(`srv/core-invoiced.ts:13`), and a staged measure version points at one `load_id` (`srv/publish.ts:56-75`). `docs/runbooks/nightly-run-gaps.md`
adds: a staged load cannot be staged again.

| Option | How | For | Against |
|---|---|---|---|
| **A. Copy-forward (recommended)** | Fetch the changes into per-run **staging** tables. Then, in one HANA transaction: create a new `load_id`, copy the last good load's rows into it **except** the rows the slices replace, insert the fetched rows. CORE and publish stay as they are | No change to CORE, stage or publish; a failed fetch never touches the last good load; rollback is unchanged | RAW grows by one full copy per night (**Measured:** 259 MB per FY 2025 load) until old loads are pruned; the HANA-internal copy time is **Open** (probe P6) |
| B. Current-state RAW plus a change log | RAW holds one live row per key and a separate history | No growth per night | Rewrites the RAW key, CORE builders and stage. A `db/` and `srv/` redesign; not for this slice |

Rules for option A:

1. **Staging is separate from RAW.** The pilot pattern (virtual table, then a real column table) is the staging layer. Names are 3.2's choice.
2. **Compose only after every slice passed its count check.** One transaction: a crash leaves no half-load.
3. **Base load = the latest load that was checked** (last good). If the last night failed, the next delta composes on the last good load and the
   window grows to cover the gap (section 9).
4. **Every compose records its base** (`base_load_id`, mode, window, cut-off) in the run record so a load can be audited back to a full load.
   A column on `Loads` or a separate run table is Codex Backend's call.
5. **Retention.** Keep the last two previous loads plus the live one, matching build plan 7.5 ("two previous full versions"). Pruning is not
   part of a night that failed.

## 4. The three layers in detail

### Layer 1: recent window (by entry date)

| Rule | Detail |
|---|---|
| Window start | `cut_off_of_last_good_run − overlap`, but never later than `today − window_days`. Defaults: `window_days` 90, `overlap` 2 days. Both are Settings (7.2), not constants |
| Column | Entry date: `BKPF-CPUDT`, `EKBE-CPUDT`, `RBKP-CPUDT`. **Verified on QAS (P4):** all three exist in `DD03L` with data element `CPUDT`. `RBKP` has no change-date field; `BKPF` also has `AEDAT` (changed on) and `UPDDT` |
| One request per day | A window of 90 days is 90 requests of one `CPUDT` each, so each request returns a few thousand rows, as design rule 1 requires. The per-day row count for `EKBE` is **Open**: 689,138 is the whole history of POs dated 2025 (**Measured**), not rows entered in a year. If the 711,702 `EKBE` rows with fiscal year 2025 (**Measured**) spread evenly over a year it would be roughly 2,000 a day, an estimate only |
| Year filter | The FY filter (decision 19) stays in every request. A window never reaches into a year that is not in scope |
| Why entry date, not posting date | A document entered today can carry a posting date months ago. A window on `BUDAT` of 90 days misses it, and the control totals would flag it only after the fact. **Verified on QAS (P4), `BKPF` FY 2025, 369,700 documents:** entered more than 30 days after posting 8,597 (2.3%), more than 60 days 2,676 (0.72%), more than 90 days 2,415 (0.65%). A posting-date window of 90 days would have missed those 2,415 |
| Entry pattern seen on QAS | FY 2025 documents were entered evenly, 28,000 to 34,000 a month from February to December 2025 (January 22,000). The last three months of 2025 hold 91,493 documents, which is 24.7% of the year, the same as the 90-day share used in section 8. After year end, about 12,300 documents (3.3%) were still entered: 9,863 in January 2026, 2,156 in August 2026, and 242 in between. QAS is a test copy, so the pattern may not match PRD |
| Why a longer window | Changes with no new row (a reversal marker, a flag) are caught only if the document is re-read, so the safety overlap and the window length matter |

### Layer 2: change-log headers (`CDHDR`, not `CDPOS`)

| Point | Detail |
|---|---|
| Why headers only | The header says "object X changed on date D". Re-reading the whole PO answers "what changed" for free. `CDPOS` was 3.4 million rows for 2025 on TST (**old repo**, aggregate) and adds nothing we use |
| Object class | Purchasing documents: `EINKBELEG`, object id = PO number. **Verified on QAS (P1):** change headers with `UDATE` in Q4 2025 and client 300: `BANF` 65,084 updates and 12,869 inserts, `BELEG` 23,505 updates, `INCOMINGINVOICE` 19,452 updates, `EINKBELEG` 15,962 inserts and 15,818 updates, `BELEGR` 4,154 updates (the seven largest of 35 groups). Creating a PO writes a change header, so S3 below is a second source for the same event. The object id joins to the 10-character PO number |
| Others worth checking | Purchase requisition `BANF`, vendor `KRED`, invoice `INCOMINGINVOICE`, FI document `BELEG`. **Recalled**, probe P1. Only `EINKBELEG` is planned for use; the rest are cheaper to re-read in full |
| Client column | **Verified on QAS (P1, SE11 display of `CDHDR`):** the first key field is `MANDANT`, type `CLNT`, data element `MANDT`. The old repo's "no client field" on TST was a search for a column called `MANDT`. Filter on `MANDANT = '300'`; the old TST count 735,478 (**old repo**) can now be re-read as a client 300 count |
| Daily slices | One `UDATE` per request and a literal object-class filter, so no request is large. Push-down of the class filter is **Open** (probe P3) |
| Window | `UDATE >= last good cut-off − overlap`. Layer 2 is cheap and exact for edits, so it can use the short "since last run" window; the 90 days is for the things it cannot see |
| Route | The DP Agent user needs `CDHDR` in the exposed tables. Build plan 0.18 (permission batch B3) lists it; its state on QAS is **Open** |
| What it misses | Changes that write no change document. **Verified in part on QAS (P2):** about 31% of POs with a goods receipt or invoice posting in the quarter have no PO change document (21,978 POs touched by `EKBE`, 15,221 with a change header, 6,757 without; the 15,221 may have one for other reasons). This is why the PO touch set (section 5) also uses `EKBE`, not only `CDHDR`, and why probe P2 compares the two |

### Layer 3: control totals

| Point | Detail |
|---|---|
| Shape | Exactly what `stageMeasure` already compares: company, period, basis, currency, line count and amount (`srv/publish.ts`). **In repo:** `expected` must be "the source system's own totals, never totals derived from the rows here" |
| Gap | Totals read **through the DP Agent** need an aggregate (`COUNT`, `SUM`, `GROUP BY`) that SAP computes. Whether the ABAP adapter pushes aggregates down is **Open** (probe P3). The pilot counts were taken by hand in SAP (DB02), not through the agent. If aggregates do not push down, totals computed from fetched rows only prove the load did not drop rows between the agent and HANA, which is weaker, and a separate SAP-side source (for example a small read-only report) is an owner decision |
| On mismatch | Re-read that company by month slice in full, check again once, then fail the run. The repair sits **inside the load step**, so the retry rule on `codex/batch-retry-decision` ("totals differ: stop") only ever sees the final answer |
| Closed years | For a closed year the nightly compares totals only for slices the delta touched, and a full comparison runs on a schedule (Q3). A silent difference in an untouched old month is exactly what layer 3 is for |
| DPC tables | No SAP-side count exists yet (PR 105 open point), so layer 3 cannot check them. Section 7 |
| Race | Postings during the run can move a total. Take each slice's SAP total right after its fetch; the single repair read absorbs the rest |

## 5. Per table: how each one is refreshed

**Class F** = re-read in full for the years in scope, every night. **Class H** = driven by a parent's changed keys. **Class P** = driven by the PO touch set.
Times are the **Measured** FY 2025 full-load seconds (section 5 of the pilot note); the F class is used where a full read costs about a minute or less.

| Table | Class | What is read | Replace rule in the copy | Full FY 2025 s |
|---|---|---|---|---:|
| `T001`, `TBSL`, `TCURX`, `TCURF` | F | Whole client | Replace all rows | 2 |
| `LFA1` | F | Vendors found in the new load's `RBKP`, `BSIK`, `BSAK`, `EKKO` (so a new vendor appears the night it first posts) | Replace all rows | 5 |
| `EKKO` | F | FY filter by document date | Replace all | 11 |
| `EBAN` | F | FY filter. Not change-log driven: assigning a PR to a PO changes the PR with no certain change document | Replace all | 46 |
| `BKPF` | F | FY filter | Replace all. The **diff against the base** (new keys, changed reversal pointer, and entry date in the window) names the documents whose lines must be re-read | 49 |
| `RBKP` | F | FY filter | Replace all. Same diff names invoices for `RSEG`/`RBCO` | 22 |
| `RSEG`, `RBCO` | F | FY filter, one request each | Replace all | 42, 31 |
| `BSIK` | F | FY filter | Replace all | 4 |
| `BSAK` | F (now) | FY filter | Replace all, then drop any key now present in `BSIK`. When scope grows: window on clearing date plus the "left `BSIK`" set (section 6) | 57 |
| `BSEG`, `FAGLFLEXA` | H | Lines of the documents the `BKPF` diff names, by company and document-number block | Delete the copy's lines of those documents, insert fetched | 843, 349 |
| `EKPO`, `EKKN`, `EKET`, `EKBE` | P | Whole POs in the touch set below, by 7-character PO block | Delete the copy's rows for those POs (all four tables), insert fetched | 170, 77, 78, 125 |
| `SAPPCE_TDPC20` | F | Company by posting date in the year | Replace all. Diff names changed chains | 16 |
| `SAPPCE_TDPC21`, `SAPPCE_TDPC01` | H | Exact chain keys the `TDPC20` diff names (section 7) | Delete the copy's rows for those chains, insert fetched | 225, 157 |

**PO touch set** (the POs to re-read in full), the union of:

| Source | How | Status |
|---|---|---|
| S1 | `CDHDR` object class `EINKBELEG`, `UDATE` since window start; object id is the PO | Verified on QAS (P1) |
| S2 | `EKBE` rows with `CPUDT` since window start (GR, invoice, reversal postings) | Column verified on QAS (P4). This is the source that covers delivery and invoice flags changing, and P2 shows `CDHDR` alone would miss about 31% of them |
| S3 | `EKKO` created since window start. `EKKO-AEDAT` is "created on" on standard SAP; the old repo's evidence says the same for `EKKN-AEDAT` (**old repo**, `DD03L` rollname `ERDAT`). Do **not** read `AEDAT` as "changed on". **Verified on QAS (P4):** `EKKO.AEDAT` has data element `ERDAT`. `EKPO.AEDAT` has `PAEDT` and `EKPO.CREATIONDATE` has `ME_PDI_CREATIONDATE`; whether `EKPO.AEDAT` moves on a GR-driven flag change is **Open**, so it is not used | Verified on QAS (P4), and covered by the `CDHDR` insert header |

**Block rule.** Group the touched keys by block (PO: 7-character prefix, about 1,000 POs; documents: company plus 6-character prefix, up to 10,000 documents),
and read each touched block whole with the FY filter, as the pilot did. This stays inside the proven pattern but over-reads: a block with one touched PO is read in full.
The worst case is every block touched, which equals a full refresh of that family, so a delta is **never slower than a full refresh of the same family** by more than the cost of finding the keys.
If more than a set share of blocks is touched (suggested 60%, a setting), the run switches to a full refresh of that family and logs why.
Reading exact keys instead of blocks needs `IN` lists to push down, which is unproven (probe P7); if it works, over-read disappears.

## 6. Deletes, reversals and moves

| Case | Rule |
|---|---|
| PO item or account assignment removed in SAP | Covered by **replace by parent**: all copy rows of a touched PO are deleted before the fetched rows go in, so a vanished `EKKN` or `EKET` row vanishes here too. This is why the PO family is replaced by PO, not upserted by key |
| PO item deleted flag (`LOEKZ`) | A normal change to the row; carried through the re-read. Status mapping stays config-driven, nothing hard-coded here |
| Invoice or FI document reversal | **Partner rule:** every fetched `RBKP`/`BKPF` row that carries a reversal pointer (`STBLG`) also queues the document it points to, with its lines. The pointer is on both documents; reading only the new one leaves the old one stale. Reversal documents are normal new rows (net, not a delete) |
| Reversal partner in a later fiscal year | **Open, Q2.** Decision 19 loads nothing from later years, so an FY 2025 invoice reversed in FY 2026 shows as un-reversed. Independent of deltas, and a real number risk |
| Open item cleared | In `BSIK` base, absent in the new `BSIK`: queue it for `BSAK` by exact key (or its document block). Catches a clearing whatever its clearing date, including a backdated one |
| Clearing reset | In the new `BSIK`, present in `BSAK` copy: delete from `BSAK`. The cross-table rule runs every night after both are refreshed |
| Rows physically deleted or archived in SAP | **Recalled, not verified:** FI documents, invoices and POs are not deleted after posting, only flagged or reversed, so this should not occur inside a closed FY 2025. Archiving would remove them. A drop in a layer 3 count with no matching reversal is treated as a failed check, not "fixed" by the delta |
| Amount sign and currency | Delta reads change which rows are present, never how a row is interpreted. `TCURX`/`TCURF` are class F. No signing or conversion logic belongs in the loader |

## 7. The down-payment chain tables (`/SAPPCE/TDPC20`, `21`, `01`)

| Point | Detail |
|---|---|
| Chain key | `BUKRS` plus `DPCNR` (**In repo**, `db/raw.cds`). `TDPC20` has `PSTNG_DATE` and `DOC_STAT`; `TDPC21` holds amounts; `TDPC01` holds the chain head |
| Nightly | Read `TDPC20` in full for the year (company by posting date: 25 slices, 16 s, 64,015 rows, **Measured**). Diff against the base: new chains, and chains whose rows or `DOC_STAT` differ. Read `TDPC21` and `TDPC01` for **exactly those chains** |
| Why exact chain keys | The pilot read blocks of 100 chain numbers and kept 18% of `TDPC21` rows (1,007,666 fetched, 181,797 kept, **Measured**). The pilot note already says production should use exact keys |
| Cost shape | The pilot cost per request is about 0.8 s (`TDPC21`) and 0.55 s (`TDPC01`) over 283 requests, so cost follows the number of requests, not rows. A delta touching a handful of chains is seconds; a full read is 6.4 min **Measured** |
| Change log | No known change-document object for this add-on. **Open.** The diff of `TDPC20` is the detector, and `TDPC20` is cheap to read in full |
| Control totals | None possible until SAP gives a count for `TDPC21`/`TDPC01` (PR 105 open point). Until then the DPC tables are checked only by chain completeness: every chain in `TDPC20` has its `TDPC21` rows, and none are orphans |
| Partial chains | Decision 19 means a chain with earlier documents in an earlier year is partial. The delta changes nothing about that |

## 8. Run time estimate

Built from the **Measured** per-table seconds. A window of 60 or 90 days is 16.4% or 24.7% of a year of **entries**; that
assumes entries spread evenly over the year. **Verified for `BKPF` on QAS (P5, partial):** monthly entries are even (section 4) and the last three months hold 24.7% of FY 2025 documents. Not checked for the PO tables, and the block count of P5 is still **Open**.
Steady state means a year that is still receiving postings, so the window rows are real. On QAS a closed FY 2025 still received about 12,300 late entries (section 4), so it is not static, but a 90-day window on today's date would see only a few.

| Part | Best case | Worst case | Basis |
|---|---:|---:|---|
| Class F tables (all of section 5 marked F) | 4.8 min | 4.8 min | Sum of the measured full-load seconds: 286 s |
| `BSEG` + `FAGLFLEXA` (class H) | 3.3 min (60 days, no over-read) | 9.8 min (90 days, blocks over-read twice) | 1,192 s × window share × over-read factor |
| PO family (class P) | 1.2 min (60 days share of 450 s) | 7.5 min (every block touched, equals full refresh) | 450 s for the four tables |
| DPC `21`/`01` (class H) | under 1 min | 6.4 min (every chain block, equals a full read) | 283 requests, 225 s + 157 s |
| Finding keys: `CDHDR`, `EKBE` entry-date, diffs | not measured | not measured | About 180 requests of daily slices; **Open** |
| Control total queries | not measured | not measured | Depends on probe P3 |
| Compose inside HANA | not measured | not measured | Probe P6 |
| **Total of the measured parts** | **about 10 min** | **about 28 min** | Against **38.5 min** for a full FY 2025 reload |

| Scope | Full reload | Delta, 90-day window |
|---|---|---|
| FY 2025 only, closed (decision 19 today) | 38.5 min, **Measured** | Not needed: mostly layer 2 and 3, a few minutes |
| One open year plus a closed one | about 77 min if both re-read | about 10 to 30 min plus a scheduled check of the closed year |
| 2012 to 2026, full history | about 5.4 h, an estimate with range 5 to 8 h | the same 10 to 30 min; the history is checked by layer 3, not re-read |

These are QAS rates on one stream, with the agent on a laptop (deviation D2 in the pilot note). **PRD rates are unknown**. Treat every figure as a planning guess until the first real delta is timed.

## 9. Failure, retry and what 3.3 must hook into

| Hook | Design |
|---|---|
| Atomic unit | A run: find keys, fetch into staging, count checks, compose the new load, totals, stage, publish. Only the last two are the existing publish path (`srv/publish.ts`) |
| Slice is the retry unit | Each slice is idempotent into staging (delete staging rows of that scope, insert). Temporary failures (agent out of memory, timeout, connection) retry that slice up to the attempt limit of the retry rule; on an out-of-memory failure **halve the block size** for that slice (the pilot lesson) |
| Resume | A retried run that keeps the same cut-off may reuse slices already in staging. A new cut-off discards them. A staged load is never staged twice, so a retried run makes a new `load_id` (runbook `nightly-run-gaps.md`) |
| Cut-off | Defined in SAP's own date, not the cloud clock. `UDATE`/`CPUDT` time zone is **Open** (probe P8); the 2-day overlap absorbs a zone difference |
| High-water mark | Advances only when a load is checked, never on a failed or partial run. Stored in the run record (3.3), not in a file |
| Missed nights | Window start = last good cut-off minus overlap, so a missed night reads two nights. If the gap exceeds the window length, the run is a **full refresh** and says so |
| Full refresh triggers | First run; gap longer than the window; failed repair; `CDHDR` unreadable (degrade, do not fail: full-refresh the PO family and raise a warning); owner "run now: full" (7.4); a scheduled drift guard (Q3) |
| Concurrency | One stream at a time and one job per source (rule 8; 7.4) |
| Run record | Run id, mode, base load, cut-off, window, slice list with status, per table the timing log of section 5 of the pilot note (start, end, seconds, rows, slices, note) plus touched-key counts, SAP count against HANA count, outcome. Feeds 7.3 (data quality) and 7.6 (alerts) |
| Alerts for 7.6 | Mismatch after repair; run mode fell back to full; run exceeded its extract window; `CDHDR` unreadable; gap longer than the window |
| Not a delta concern | Which measures publish together, the schedule, and the missed-run grace period: already listed as choices in `nightly-run-gaps.md` |

## 10. Rule 1 to 9 check, and what must be proven first

| Section 7 rule (pilot note) | How the delta keeps it |
|---|---|
| 1 Small requests | Daily slices for key finding; block or exact-key reads for rows; a run switches to full for a family rather than send a big request |
| 2 Slice keys per table | Same keys as the pilot (PO 7-character block; company plus 6-character document block; company plus date for `TDPC20`), narrowed to touched keys; exact chain keys for `TDPC21`/`01` |
| 3 Year filter and literals | Window dates, days and key lists are written as literals in the request text |
| 4 Client 300, read only | Every request carries it (`RCLNT` for `FAGLFLEXA`, the `CDHDR` column per probe P1) |
| 5 Count check | Per slice, plus layer 3 per company by month. A mismatch fails the run |
| 6 Timing log | Per table and per slice, with mode and window added |
| 7 Streaming Read off | Unchanged |
| 8 One stream | Unchanged |
| 9 `JOD_PILOT` throwaway | The delta uses the loader's own staging, not the pilot schema |

**Probes before building** (aggregates or metadata only; QAS client 300; owner's session). Status after the 14 Dec DB02 reads is in the last column:

| # | Question | Evidence | Settles | Status, 14 Dec |
|---|---|---|---|---|
| P1 | `CDHDR` columns (is the client column `MANDANT`?), object classes with counts | `SE11` display of `CDHDR`; grouped count by `OBJECTCLAS` and `CHANGE_IND`, Q4 2025, client 300 | Layer 2 filter and the open client question | **Done.** Client column is `MANDANT`; `EINKBELEG` has inserts and updates (section 4). Still **Open:** whether the DP Agent user can read `CDHDR` (build plan 0.18) |
| P2 | Do GR and invoice postings write a PO change document? | POs with new `EKBE` rows entered in Q4 2025, and how many have an `EINKBELEG` change header in Q4 2025 | Whether layer 2 needs S2 | **Done in part.** 21,978 POs touched, 15,221 with a change header, 6,757 (30.7%) without. S2 is required. The cause of the 15,221 is not shown |
| P3 | Do `COUNT`, `SUM`, `GROUP BY` and the object-class filter push down through the ABAP adapter? | Timing or plan on a virtual table with a day slice | Layer 3 source, request sizes | **Not run.** Needs the HANA Cloud side and the DP Agent, not SAP |
| P4 | Do the entry-date columns exist, and how late are documents entered? | `DD03L`; grouped counts on `BKPF` FY 2025 | The window column, entry date over posting date | **Done.** Columns exist; 0.65% of FY 2025 documents entered more than 90 days after posting (section 4) |
| P5 | How many document and PO blocks does a real 60 and 90 day window touch? | Count of distinct blocks | Over-read factor and the section 8 range | **Done in part.** Even monthly spread for `BKPF` confirmed; block counts not taken |
| P6 | Time of the HANA-internal copy of a full load | `INSERT ... SELECT` on the pilot schema or synthetic data. No SAP | Compose cost, storage and retention | **Not run.** HANA Cloud only |
| P7 | Does an `IN` list of about 1,000 keys push down? | One timed request | Exact keys instead of blocks | **Not run.** DP Agent route |
| P8 | Time zone of `UDATE` and `CPUDT` against UTC | One row's metadata or a day's boundary count | Cut-off definition | **Not run** |

DB02 queries used (SQL Editor, `SELECT` only, schema `SAPABAP1`, `MANDANT`/`MANDT` = `'300'`, one result row or at most 35 grouped rows each,
no business row read): grouped count on `CDHDR` by object class and change type for `UDATE` in Q4 2025; the `EKBE` to `CDHDR` comparison of
distinct POs for Q4 2025; one aggregate on `BKPF` (`GJAHR` 2025) for the entry-date lag and the count of documents changed after entry; two aggregates of
`BKPF` documents by entry month; one metadata read of `DD03L` for the date fields of `BKPF`, `RBKP`, `EKBE`, `EKKO`, `EKPO`, `EBAN`. `SE11` was used
for the `CDHDR` field list. Nothing was written. QAS entry dates reflect how the test copy was built, so the late-entry shares are a guide, not a PRD forecast.

## 11. Open owner questions

Work continues without these; the nightly default is chosen so that none blocks 3.2.

| # | Question | Recommendation |
|---|---|---|
| Q1 | Does the nightly in release 1 cover only closed FY 2025 (decision 19), or also the open year? | If only FY 2025: nightly = full FY 2025 refresh plus layer 3. Delta mode built in the same engine and enabled by a setting when a second year is allowed |
| Q2 | A reversal or clearing posted in a later year for an FY 2025 document: load that one partner row, or accept the stale view? | Load partner documents only, with a visible "partner outside scope" count. Needs an owner call because it widens decision 19 |
| Q3 | Scheduled full refresh as drift guard? | Monthly, outside business hours, plus after any failed repair |
| Q4 | Keep how many nightly loads in RAW? | Live plus two previous (7.5), pruned only after a good night |
| Q5 | Window default | 90 days, overlap 2 days, both in Settings |

## 12. For Codex Backend (3.2 and 3.3)

1. Build the loader around **a slice list**: table, literal filter, replace rule. Full and delta then differ only in how the list is made.
2. Keep staging separate from RAW and compose a new `load_id` in one transaction (option A).
3. Class F tables first; they are the whole nightly at FY 2025 scope.
4. The T8 loader test (note on PR 91) should include one case per replace rule in section 6: removed account assignment, reversal partner, item cleared, clearing reset.
5. Nothing in `db/` or `srv/` is changed by this note. Whether `Loads` gains a base column is your call.
