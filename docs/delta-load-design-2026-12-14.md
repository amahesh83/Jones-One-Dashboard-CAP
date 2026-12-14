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

## In plain words

Think of the app's copy of SAP as a photo album of FY 2025.

1. **Night one:** photograph everything once. Measured on QAS: about 40 minutes.
2. **Every night after:** ask SAP three questions. (a) Which documents were typed in since last night? (b) Which old purchase orders were edited, according to SAP's change log? (c) Do the monthly totals still match?
3. **Re-read only those, and swap them into our copy.** Example: PO 4500001 has 3 items. In 2026 someone changes the quantity of item 2. The change log says "PO 4500001 changed". We read PO 4500001 again (header, 3 items, account lines, delivery lines, history, about 48 rows) and replace our rows for it. The other 65,941 FY 2025 POs are not touched.
4. **Why the whole PO and not just item 2:** the change log header says which PO changed, not which item, and a PO is only about 48 rows. What costs time is the number of requests to SAP, not the number of rows.
5. **The catch:** a goods receipt or an invoice posted against an old PO does not always leave a change-log header. On QAS, 7,381 of 10,000 FY 2025 POs that got a posting in 2026 had no change header. So we also ask "which POs got a new posting line since last night?" (section 5, source S2).
6. **SAP does not push anything.** Our nightly job pulls: it asks SAP for the changed keys, then asks for those rows (decision 5: batch only, no triggers on ECC).

Owner decisions, 14 Dec 2026: **production = one full FY 2025 load, then nightly deltas; test works the same way.** Three more were decided the same evening and are recorded in section 11 and `docs/decisions.md` (30): reversal and clearing partners from later years are loaded (Q2), SAP's own totals tables are the control source (Q6), and three nightly loads are kept (Q4). Evidence from QAS for old FY 2025 POs changed in 2026 is in section 13, the options we compared are in section 14.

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
3. **Decided (owner, 14 Dec 2026): one full FY 2025 load, then nightly deltas, in production and in test.** The measured full reload
   (**38.5 min**) stays as the repair path and the drift guard. A delta is estimated at **about 10 to 30 minutes** at one year of volume
   (section 8) and is tiny at today's QAS pattern (about 50 touched POs a night, section 13). The cost of a delta depends on the window,
   not on how much history is held, while a full reload grows with every year (5.4 h estimated for 2012 to 2026).
4. **Biggest design fact from the repo:** a load is a complete snapshot (`load_id` is part of every RAW key; `buildInvoiced` and
   `stageMeasure` read one `load_id`). A delta therefore has to **produce a new complete load** by copying the last good one inside
   HANA and applying the changes, not append a partial load (section 3). This costs storage per night, which Q4 settles: three nightly loads are kept (decided 14 Dec).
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
3. **Base load = the latest load that was successfully published** and is immutable (Codex Backend review, 14 Dec: `checked` can still mean unpublished). If the last night failed, the next delta composes on that load and the
   window grows to cover the gap (section 9).
4. **Every compose records its base** (`base_load_id`, mode, window, cut-off) in the run record so a load can be audited back to a full load.
   A column on `Loads` or a separate run table is Codex Backend's call.
5. **Retention: keep 3 nightly copy-forward `load_id`s (owner decision, 14 Dec 2026, Q4).** The 3 are the newest published loads. HANA Cloud `vob-hana-dev` has 32 GB RAM and 120 GB disk, and the owner's earlier analysis puts full 2012 to 2026 at about 800 MB, so 3 copies fit easily. Two guards from the earlier rule stay, because they cost nothing: a load that a live or rollback version of any measure still points to (build plan 7.5, "two previous full versions") is never pruned even if it is older than the newest 3, and nothing is pruned in a night that failed. Whether those guards ever keep a 4th load is Codex Backend's to confirm when building 3.3. Size, from the measured 259 MB per FY 2025 load: three comparable RAW copies are about 777 MB, before staging, CORE and MART, transaction peaks and Vendor Onboarding on the shared instance. Probe P6 (copy time) still runs; if it shows a problem, the owner is asked again.

### The copy step in plain words (owner question, 14 Dec)

| Question | Answer |
|---|---|
| What is copied? | The rows of the last good load, inside HANA Cloud, into a new load, leaving out the POs and documents that are about to be replaced. Then the freshly read rows are added |
| Who does it? | The loader job (build plan 3.2 and 3.3), automatically, as SQL inside HANA (`INSERT ... SELECT`). No person is involved and SAP is not touched by the copy. Codex Backend builds it |
| How long? | **Open, not measured** (probe P6). My expectation, not verified: seconds to about a minute for 6.26 million rows, because the data never leaves HANA |
| How much space? | **Measured:** 259 MB for one FY 2025 load. Keeping the live load and two previous ones is about 0.8 GB. All history would be several times that (the source size ceiling in the pilot note is about 3 GB) |
| Why is it needed? | Only because every RAW row carries a `load_id` and a load is staged and published as one whole. It is not an SAP need |
| Simpler alternative | Update one set of RAW tables in place (a single `MERGE` in one transaction, after the counts and totals have passed; a failed check rolls back, so the safety is the same). No copy, no extra space. The price: the RAW keys, the CORE builders and the stage and publish code (Codex Backend's files) have to change, and RAW no longer keeps a snapshot per load, which `db/raw.cds` says decision 6 intends. Codex Backend's file list for the in-place option: `db/raw.cds`, `db/raw-committed.cds`, `load/synthetic.ts`, the affected `srv/core-*.ts` builders and the `srv/publish.ts` and `db/mart.cds` lifecycle handling. Copy-forward leaves `srv/core-invoiced.ts` and `srv/publish.ts` unchanged and adds loader and run-schema code only |
| My recommendation | Keep the copy for release 1: nothing existing is rewritten and FY 2025 is small. Measure P6. Switch to the in-place update if the copy takes minutes or space gets tight. Codex Backend is asked to challenge this (issue #58) |

## 4. The three layers in detail

### Layer 1: recent window (by entry date)

| Rule | Detail |
|---|---|
| Window start | `cut_off_of_last_good_run − overlap`, but never later than `today − window_days`. Defaults: `window_days` 90, `overlap` 2 days. Both are Settings (7.2), not constants |
| Column | Entry date: `BKPF-CPUDT`, `EKBE-CPUDT`, `RBKP-CPUDT`. **Verified on QAS (P4):** all three exist in `DD03L` with data element `CPUDT`. `RBKP` has no change-date field; `BKPF` also has `AEDAT` (changed on) and `UPDDT` |
| One request per day | A window of 90 days is 90 requests of one `CPUDT` each, so each request returns a few thousand rows, as design rule 1 requires. The per-day row count for `EKBE` is **Open**: 689,138 is the whole history of POs dated 2025 (**Measured**), not rows entered in a year. If the 711,702 `EKBE` rows with fiscal year 2025 (**Measured**) spread evenly over a year it would be roughly 2,000 a day, an estimate only |
| Year filter | The FY filter (decision 19) stays in every request. A window never reaches into a year that is not in scope. **One exception, decided 14 Dec 2026 (Q2):** the partner rule (section 6) loads, by exact source key, a reversal or clearing document posted in a later fiscal year when the document it points to is in scope |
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
| Gap | Totals read **through the DP Agent** need an aggregate (`COUNT`, `SUM`, `GROUP BY`) that SAP computes. Whether the ABAP adapter pushes aggregates down is **Open** (probe P3). The pilot counts were taken by hand in SAP (DB02), not through the agent. If aggregates do not push down, totals computed from fetched rows only prove the load did not drop rows between the agent and HANA, which is weaker, and a separate SAP-side source is needed. **Decided 14 Dec 2026 (Q6):** the source is SAP's own totals tables, with row counts, and no extra custom report: `FAGLFLEXT` for G/L totals and `LFC1` for vendor totals. **Recalled, not verified:** that these tables hold the totals Layer 3 needs, and in what form (per company, ledger, account and period). They are to be checked in DB02 on QAS (probe P9) before the build relies on them. Codex Backend adds: it must use the same cut-off and the same company, month, basis, currency, sign and row-count definitions as `stageMeasure`; counts or sums from extracted rows are transfer checks only; and a measure with no eligible source totals stays unpublished (Q6) |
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

**Block rule (many touched keys).** Group the touched keys by block (PO: 7-character prefix, about 1,000 POs; documents: company plus 6-character prefix, up to 10,000 documents),
and read each touched block whole with the FY filter, as the pilot did. This stays inside the proven pattern but over-reads: a block with one touched PO is read in full.
The worst case is every block touched, which equals a full refresh of that family, so a delta is **never slower than a full refresh of the same family** by more than the cost of finding the keys.
If more than a set share of blocks is touched (suggested 60%, a setting), the run switches to a full refresh of that family and logs why.

**Slice contract (Codex Backend review).** A slice carries more than its fetch filter: a typed source, client, fiscal scope, cut-off, the explicit keys it is allowed to replace, and evidence that it completed. Rows read beyond the touched keys (block over-read) never widen what is deleted: only the touched keys are replaced. Overlapping slices must give the same result when applied twice. An **empty** answer for a PO means the PO has no rows in SAP only if the request is recorded as complete; a **failed** request deletes nothing.
Reading exact keys instead of blocks needs `IN` lists to push down, which is unproven (probe P7); if it works, over-read disappears.

**Few touched keys: read them one by one.** If only a few POs are touched, ask SAP for each PO by its number (`EBELN = '<number>'`, a literal, in each of the four PO tables) instead of for a block of 1,000. The QAS pattern for FY 2025 POs in 2026 is about 51 touched POs a night on average (section 13). Scattered over the 69 blocks that would hit about 36 of them, roughly 4 minutes at the measured block times, against 51 POs x 4 tables = about 204 small requests, estimated at 2 to 3 minutes (request cost 0.55 to 0.8 s per request is measured on the `TDPC` tables only, not on PO tables). With `IN` lists of about 50 numbers it would be 4 requests. The loader picks the cheaper of the three by estimate and logs which one it used. Thresholds are set after the first real timings.

## 6. Deletes, reversals and moves

| Case | Rule |
|---|---|
| PO moves in or out of the year | `EKKO` is re-read in full every night (class F), so compare it with the base (Codex Backend): a PO whose document date (`BEDAT`) has left the scope has all its rows removed; one that has entered it, for example backdated into FY 2025, is added to the touch set. This needs no log event. Seen on QAS: 183 FY 2025 POs were created in 2026 (section 13) |
| PO item or account assignment removed in SAP | Covered by **replace by parent**: all copy rows of a touched PO are deleted before the fetched rows go in, so a vanished `EKKN` or `EKET` row vanishes here too. This is why the PO family is replaced by PO, not upserted by key |
| PO item deleted flag (`LOEKZ`) | A normal change to the row; carried through the re-read. Status mapping stays config-driven, nothing hard-coded here |
| Invoice or FI document reversal | **Partner rule:** every fetched `RBKP`/`BKPF` row that carries a reversal pointer (`STBLG`) also queues the document it points to, with its lines. Partners are resolved by the **full source key including fiscal year** (an invoice reversed in the next year has a different year in its key). The pointer is on both documents; reading only the new one leaves the old one stale. Reversal documents are normal new rows (net, not a delete) |
| Reversal or clearing partner in a later fiscal year | **Decided 14 Dec 2026 (owner, Q2; `docs/decisions.md` 30).** Load the reversal and clearing documents posted in a later fiscal year, even when the original is FY 2025, found by the partner rule and the `BSIK`/`BSAK` rules above and fetched by their full source key including fiscal year. Each one is **reported in its own posting period**; the original document's period is **not restated**. So the FY 2025 figures stay as they were posted, and the later-year reversal shows in the later period. Only the partner row (document header and lines) is loaded, never the rest of that year. The run shows a count of partner documents loaded from outside the year. This widens decision 19 for those rows only |
| Open item cleared | `BSIK` and `BSAK` are reconciled by the full vendor-item identity (company, document, fiscal year, line) at one consistent cut-off. In `BSIK` base, absent in the new `BSIK`: queue it for `BSAK` by exact key (or its document block). Catches a clearing whatever its clearing date, including a backdated one |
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

**These are extraction estimates only** (Codex Backend review). They leave out key discovery, the source controls, the in-HANA compose, the CORE build, retries and contention with other work, and there is no PRD timing. The 51-POs-a-night figure is a QAS test-copy pattern, the per-PO request times borrow the `TDPC` request rate, and the block fan-out and the copy time are unmeasured.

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
| FY 2025 only (decision 19, the production plan) | 38.5 min once, **Measured** | A few minutes: about 50 touched POs a night on QAS, plus the full tables of class F (section 13) |
| One open year plus a closed one | about 77 min if both re-read | about 10 to 30 min plus a scheduled check of the closed year |
| 2012 to 2026, full history | about 5.4 h, an estimate with range 5 to 8 h | the same 10 to 30 min; the history is checked by layer 3, not re-read |

These are QAS rates on one stream, with the agent on a laptop (deviation D2 in the pilot note). **PRD rates are unknown**. Treat every figure as a planning guess until the first real delta is timed.

## 9. Failure, retry and what 3.3 must hook into

| Hook | Design |
|---|---|
| Atomic unit | A run: find keys, fetch into staging, count checks, compose the new load, totals, stage, publish. Only the last two are the existing publish path (`srv/publish.ts`) |
| Slice is the retry unit | Each slice is idempotent into staging (delete staging rows of that scope, insert). Temporary failures (agent out of memory, timeout, connection) retry that slice up to the attempt limit of the retry rule; on an out-of-memory failure **halve the block size** for that slice (the pilot lesson) |
| Runner state | Grace period, missed versus stuck detection, durable run and slice state, a lease so two runners cannot start at once, resume from the same manifest, bounded transient retries and one repair before staging live in the runner. The two pure decision functions stay as they are (Codex Backend review) |
| Resume | A retried run that keeps the same base, cut-off and parameters may reuse slices already committed to staging. A new cut-off discards them. A staged load is never staged twice, so a retried run makes a new `load_id` (runbook `nightly-run-gaps.md`) |
| Cut-off | Defined in SAP's own date, not the cloud clock. `UDATE`/`CPUDT` time zone is **Open** (probe P8); the 2-day overlap absorbs a zone difference |
| High-water mark | Advances only after the agreed publication unit has been published (`checked` can still mean unpublished), never on a failed or partial run. Stored in the run record (3.3), not in a file. Which measures publish together is still a choice in `nightly-run-gaps.md` |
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
| P7 | Do filters on exact keys push down: one PO by equality, the same PO as a one-item list, then a small scattered list against the equivalent block? | Remote plan or rows transferred, exact counts and elapsed time, in a separately authorised bounded check (Codex Backend) | Exact keys instead of blocks, and the thresholds | **Not run.** DP Agent route |
| P8 | Time zone of `UDATE` and `CPUDT` against UTC | One row's metadata or a day's boundary count | Cut-off definition | **Not run** |
| P9 | Do `FAGLFLEXT` and `LFC1` hold the totals Layer 3 needs, and do they match the line tables? | Metadata read of both in `SE11`/`DD03L`; one aggregate per table for one company code and FY 2025, compared with the same aggregate on `FAGLFLEXA` and `BSEG`/`LFA1`-side lines (counts and totals only, no business row, client 300) | Layer 3 source (Q6, decided) | **Not run.** To be checked in DB02 on QAS. Both tables are **Recalled, not verified** |

DB02 queries used (SQL Editor, `SELECT` only, schema `SAPABAP1`, `MANDANT`/`MANDT` = `'300'`, one result row or at most 35 grouped rows each,
no business row read): grouped count on `CDHDR` by object class and change type for `UDATE` in Q4 2025; the `EKBE` to `CDHDR` comparison of
distinct POs for Q4 2025; one aggregate on `BKPF` (`GJAHR` 2025) for the entry-date lag and the count of documents changed after entry; two aggregates of
`BKPF` documents by entry month; one metadata read of `DD03L` for the date fields of `BKPF`, `RBKP`, `EKBE`, `EKKO`, `EKPO`, `EBAN`. `SE11` was used
for the `CDHDR` field list. Nothing was written. QAS entry dates reflect how the test copy was built, so the late-entry shares are a guide, not a PRD forecast.

## 11. Open owner questions

Work continues without these; the nightly default is chosen so that none blocks 3.2. Q1, Q2, Q4 and Q6 are decided; Q3 and Q5 are still defaults.

| # | Question | Recommendation |
|---|---|---|
| Q1 | **Decided 14 Dec 2026 (owner):** production is one full FY 2025 load, then nightly deltas, the same in test | None. Full reload stays as repair and drift guard |
| Q2 | **Decided 14 Dec 2026 (owner):** load reversal and clearing documents posted in a later fiscal year, even when the original is FY 2025; report each in its own posting period; do not restate the original period | Closed. Section 6; `docs/decisions.md` 30 |
| Q3 | Scheduled full refresh as drift guard? | Monthly, outside business hours, plus after any failed repair |
| Q4 | **Decided 14 Dec 2026 (owner):** keep 3 nightly copy-forward `load_id`s | Closed. Section 3 rule 5 |
| Q6 | **Decided 14 Dec 2026 (owner):** SAP-side control totals are row counts plus SAP's own totals tables, `FAGLFLEXT` (G/L) and `LFC1` (vendor), with no extra custom report. Both tables are recalled, not verified | Closed, subject to probe P9 (check in DB02 on QAS). If P9 shows they do not fit, the owner is asked again |
| Q5 | Window default | 90 days, overlap 2 days, both in Settings |

## 12. For Codex Backend (3.2 and 3.3)

1. Build the loader around **a slice list**: table, literal filter, replace rule. Full and delta then differ only in how the list is made.
2. Keep staging separate from RAW and compose a new `load_id` in one transaction (option A).
3. Class F tables first; they are the whole nightly at FY 2025 scope.
4. The T8 loader test (note on PR 91) should include one case per replace rule in section 6: removed account assignment, reversal partner, item cleared, clearing reset.
5. Nothing in `db/` or `srv/` is changed by this note. Whether `Loads` gains a base column is your call.
6. Challenge the copy step (section 3) and the alternatives (section 14), and own test T-A (section 13).
7. Owner decisions of 14 Dec 2026 to build to: load later-year reversal and clearing partners by full key, each reported in its own period, with a count (Q2, section 6); keep 3 nightly loads with the two safety guards in section 3 rule 5 (Q4); Layer 3 totals come from `FAGLFLEXT` and `LFC1` plus row counts once probe P9 confirms them (Q6). Add one synthetic test for the out-of-year partner: an FY 2025 invoice reversed in FY 2026 keeps its FY 2025 figure and the reversal lands in the 2026 period.

## 13. An old PO changed later: evidence and test (owner question, 14 Dec)

**Question:** a PO dated in FY 2025 is changed in FY 2026. Does the nightly delta capture it? **Yes, by three routes, and none of them is enough alone.**

| Route | What it catches | Table rows re-read |
|---|---|---|
| Change-log header (`CDHDR`, class `EINKBELEG`) | PO edited: quantity, price, deletion flag, account lines, schedule lines; and POs created later with an old date | The whole PO: `EKKO` (class F, already re-read), `EKPO`, `EKKN`, `EKET`, `EKBE` |
| New `EKBE` row entered since the last run (`CPUDT`) | A goods receipt or invoice posted against the old PO, which often leaves no change header | The same whole PO |
| Control totals by company and month | Anything the first two missed | The company by month slice |

**QAS evidence, read through DB02 on 14 Dec 2026 (client 300, counts only, nothing written).** Population: the 65,942 POs with a document date in 2025.

| What | Count |
|---|---:|
| FY 2025 POs with an update header (`CHANGE_IND` `U`) dated 2026 | 3,467 (5.3%) |
| FY 2025 POs created in 2026 with a 2025 date (header type `I`) | 183 |
| Either of the two | 3,635 (5.5%) |
| FY 2025 POs with a new `EKBE` row entered in 2026 (2 Jan to 5 Aug 2026, 95,775 rows, 185 entry days) | 10,000 |
| of those, with any change header in 2026 | 2,619 |
| of those, with no change header | 7,381 (73.8%) |
| Touched by at least one route (10,000 + 3,635 - 2,619) | 11,016 (16.7% of the year's POs) |
| Average per day over the 217 days from 1 Jan to 5 Aug | about 51 POs |

The round 10,000 looks like a test-data effect, not a business rate, so read it as proof that the route works, not as a forecast.

What the edits changed (counts of field changes in the change items of the 3,467 edited POs, the nine largest of 78 field rows): `EKPO` change date 17,438 changes in 3,114 POs; net value (`NETWR` and `EFFWR`) 10,737 in 1,929; gross value 10,139 in 1,890; item quantity 6,953 in 924; schedule line quantity 6,937 in 924; account line quantity 6,937 in 924; deletion flag 5,560 in 1,070; net price 4,003 in 1,146. Quantity, value and deletion flag are all columns our raw tables hold, so an edit that is not captured gives a wrong number.

**One record or the whole PO.** The 3,467 edited POs hold 164,769 rows in the four PO tables (`EKPO` 23,532, `EKKN` 23,533, `EKET` 23,532, `EKBE` 94,172), which is about 48 rows a PO. Only 13,119 of the 23,532 items (56%) actually changed. Re-reading the whole PO is about 12 times more rows than the changed items alone, and it still costs seconds, because the cost is the number of requests. The change header names the PO, not the item, and an `EKBE` posting names the PO and item but changes flags on the PO, so the PO is the safe unit.

**Test plan.**

| Test | Where | What it proves | Who |
|---|---|---|---|
| T-A | CI, synthetic, no SAP | An FY 2025 PO is loaded. Then in a synthetic 2026 batch: change an item quantity, add a goods receipt only, remove an account line, set a deletion flag, create a PO backdated into 2025, move a PO's date out of 2025. After one delta, our rows equal the fixture for each case. Two negative controls: with the change-log source switched off the edit-only case is missed; with the `EKBE` source switched off the receipt-only case is missed. Each source earns its place. Isolate the fixtures (edit-only, posting-only) and hold the repair layer out of the two controls so each detector is proven alone. Also: full against delta parity, empty answer against failed request, clearing and reset, reversal pairs, duplicate overlap, and a crash and retry that keeps the prior published pointer (Codex Backend review) | Codex Backend (with the 3.2 and 3.3 tests; T8 in the PR 91 note) |
| T-B | QAS, read-only compare, after the first full load | Pick 50 edited POs, 50 posting-only POs and the backdated ones by query (numbers kept out of git). After a delta night, per PO compare row counts in the four tables and the sums of net value and quantity with SAP through DB02. Zero differences. Only counts and pass or fail go in the repo | Owner session with an agent, once the loader exists |
| T-C | QAS, owner edits | The owner edits, by hand in QAS, one old FY 2025 PO (quantity), posts one goods receipt and sets one deletion flag, after the first full load. The next delta must show all three. This is the only test that proves capture of a change made after our copy was taken, because the 14 Dec pilot load already contains the 2026 edits. Agents never write to SAP | Owner |

## 14. Alternatives compared (owner question, 14 Dec)

| Option | How it finds changes | One record at a time | Deletes | Needs on the SAP side | Fit with decisions |
|---|---|---|---|---|---|
| **A. Batch delta by changed keys (this design)** | Pulls: new entries, change headers, then re-reads the touched PO or document | Yes, per PO or per document | Replace by parent removes vanished child rows | Nothing new on ECC; read access to `CDHDR` (build plan 0.18) | Fits decision 5 |
| B. Full reload every night | None needed | No | Automatic | Nothing | Fits. 38.5 min for FY 2025 (measured), grows with each year. Kept as the repair and drift guard |
| C. Real-time replication (SLT, or SDI log reader or triggers on the source database) | The database records every change | Yes, exact | Exact | Triggers or a log reader on the ECC database, Basis work, licence review | **Against decision 5** (no real-time replication or triggers on ECC) and risk R2 (no direct-database fallback). Revisit only if the owner changes decision 5 |
| D. SAP extractors with a delta queue (ODP), or ABAP CDS views with delta | SAP tracks the delta itself | Yes | Depends on the extractor | Basis activates each extractor; covers business objects, not our raw tables one for one. Availability on this ECC not checked. Build plan risk R3 names SAP Note 3255746 as a possible limit on this kind of use; its content is not checked here | Not chosen. A feasibility check is cheap and could replace the change-header detector later |
| E. Upsert by a change-date column only (for example `EKPO` change date after the last run) | One date column | Yes | No | Nothing | Not enough alone. It moved in 3,114 of the 3,467 edited POs, but whether a goods receipt moves it is **Open**, and it cannot see removed account or schedule lines. Fine as an optional extra detector |

**Recommendation.** A, with B as the repair path and a scheduled drift guard (owner decides how often, Q3). A is not perfect: it relies on two detectors, and a third silent way of changing a PO that we have not found would be missed until the control totals or the next full reload. The control totals need SAP-side aggregates (probe P3, not yet run). If P3 fails, the weekly full reload becomes the main safety net, at 38.5 min a time for FY 2025. This is a judgement, not a measured result, and Codex Backend is asked to challenge it (it did; section 15). **Codex Backend point 9:** a SAP-maintained delta feed (row D) could replace our key discovery later, but only if the owner approves it and its coverage of the tables in section 5 is proven first. Until then option A stands.

## 15. Codex Backend design review, 14 Dec 2026 (issue #58) and our response

Independent review by Codex Backend of the design as merged in PR 120. Every point is accepted; none needed pushing back. Verdicts are Codex's.

| # | Question | Codex verdict | Our response | Now in |
|---|---|---|---|---|
| 1 | Slice engine | agree | Accept. A slice also needs typed source, client, fiscal scope, cut-off, explicit replacement keys and completion evidence; over-read never widens deletion | Section 5 |
| 2 | Copy-forward | agree | Accept. In-place `MERGE` would change `db/raw.cds`, `db/raw-committed.cds`, `load/synthetic.ts`, the `srv/core-*.ts` builders and publish handling; rollback alone does not keep source snapshots | Section 3 |
| 3 | Retention | unsure | Accept. Retention by reference to live and rollback versions; 3 copies about 777 MB, 4 about 1,036 MB; test next to Vendor Onboarding | Section 3, Q4 |
| 4 | Fetch granularity | unsure | Accept. Equality first, blocks as the measured fallback; compare equality, singleton list, scattered list and block before fixing thresholds | P7 |
| 5 | Replacement rules | disagree | Accept all: base and current `EKKO` diff for year moves; empty answer against failed request; partners by full key with fiscal year; `BSIK`/`BSAK` by full item identity; Q2 before importing out-of-year partners | Sections 5 and 6 |
| 6 | Source totals | agree | Accept. Independent SAP-side totals at the same cut-off if aggregates do not push down; extracted-row totals are transfer checks only; measure stays unpublished without them | Layer 3, Q6 |
| 7 | Failure and retry | agree | Accept. Runner holds grace, stuck detection, lease and resume; watermark advances only after publication | Section 9 |
| 8 | Synthetic CI | agree | Accept the extra cases and the isolated controls | Section 13 |
| 9 | Alternatives | agree | Accept. A SAP-maintained delta feed could replace key discovery later if the owner approves and coverage is proven | Section 14 |
| 10 | Estimates | disagree | Accept. The 10 to 30 min figure is extraction only; it leaves out discovery, controls, compose, CORE build, retries and contention | Section 8 |

**Owner decisions, 14 Dec 2026, all taken:** Q2 (load out-of-year reversal and clearing partners, each in its own period), Q6 (SAP's own totals tables `FAGLFLEXT` and `LFC1` plus row counts, no custom report, probe P9 first) and Q4 (keep 3 nightly loads). Where the table above says "owner decision" or "independent SAP-side totals" (rows 3, 5 and 6), read these decisions.
