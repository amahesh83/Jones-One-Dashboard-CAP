# Wave 2 preparation — `age.bands` financial rule contract (proposed)

Status: **PREPARATION ONLY — PROPOSED, AWAITING OWNER APPROVAL.**
No calculation, configuration, service, schema or UI change is made in this preparation.
Owner approval of this financial rule contract is required before any calculation change.
This document and the accompanying fixture/tests are preparatory contracts; they are not
evidence of implemented functionality.

## Proposed rule: Commitment Ageing `age.bands`

- Rule id: `age.bands`, scope `WORKSPACE` or approved company override (`C:<company code>`),
  whole typed value replacement (never merge arrays).
- Current fixed default preserved: `[30, 60, 90]` inclusive upper limits with the 730-day
  look-back. Current labels: `0-30`, `31-60`, `61-90`, `91+`; rows outside the look-back
  (age < 0 or age > 730) remain counted separately, never silently dropped.
- Proposed configurable model:
  - Ordered, strictly increasing, unique whole-day upper bounds (positive integers; no
    fractions, strings or exponent notation), below the approved 730-day horizon.
  - Inclusive upper limits; lower bound of band 1 is 0; lower bound of each later band is the
    previous upper bound + 1. Final interval is automatic (`> last bound` through 730) and can
    never be edited or closed.
  - Default remains `[30, 60, 90]`; no default change.
  - Workspace/company precedence, `INHERIT`/`BASELINE`, effective dates
    (`fromDate <= businessDate < untilDate`, open end when `untilDate` is null) and immutable
    timeline segments follow the pack `05-Platform-contract.md` proposal. A company override
    replaces the whole typed value; workspace changes must account for inherited and shadowed
    companies.
  - Effective only on a new publication/version of the affected measure: no retroactive
    restatement of already published versions, reports, drills or exports. Old versions keep
    the bounds they were published with.
  - Preview/impact is server-side, bounded, aggregate output only; no full row pulls over HTTP
    and no write/activation from preview.
  - Exact records (proposed tables from pack 05): `PolicyRequest`/`RequestItem` (scope, rule id,
    operation `SET`, canonical value, schema revision, effective date, reason, base generation),
    `Impact`/`ImpactCell` (per company/measure/basis/currency/bucket with `oldExact`,
    `newExact`, `deltaExact`, `coverage`, `oldVersion`, `requiredEffect: RECALCULATE`),
    `ReviewDecision` (independent reviewer, digest, no self-approval), `PolicyVersion`, `Binding`
    (scope, rule id, from/until, replaces, recorded time), `Release`, `AppliedPolicy` (company,
    measure, dataVersion, ruleSetId, effectiveDate, resolvedValues, algorithmRevision,
    releaseId, appliedAt), `ActivePointer`, `PolicyEvent` (append-only audit) and
    `CommandReceipt` (idempotency).
  - Coverage: published version/coverage must expose the applied band bounds, rule set/policy
    version, algorithm/metric revision, look-back 730, effective date and source data versions.
    Drill-through, reports and exports resolve the same pinned version and bounds.
  - Audit: append-only event per action with actor, UTC timestamp, scope, canonical before/after,
    reason/request id and definition/version; failed validation stores nothing; no change to
    existing audit semantics.
  - Rollback: restoring a policy creates a new request/policy version linked to the previous
    approved version; never delete history and never mutate existing versions or events. Policy
    rollback is separate from data snapshot rollback (`snapshots.rollback_steps`); neither
    setting is reused for the other. Ordinary editors cannot make retroactive changes.
  - Evolve the implementation via typed adapters (`srv/rules/*`) rather than generic formulas or
    client-supplied SQL/columns. Keep default parity exact until owner approval.

## Preserved #427 / #428 contracts

- `lines_truncated` is always `false`; the complete sorted line list is published (no 5,000-row
  publication cap). Drill/read contracts remain complete and bounded per request.
- Export remains capped: more than 5,000 rows returns 422 `TooManyRows`. Uncap implies no
  unbounded interactive query or export.
- `config/commitment-ageing.json` and `AGEING_SETTINGS` in `load/run-now.ts` stay in equality;
  if Wave 2 changes the settings/config contract, update
  `test/run-now.test.js:968` (`assert.deepEqual(AGEING_SETTINGS, config)`) together with the
  config change (and review `test/run-problems.test.js` which imports `AGEING_SETTINGS`).
- Existing commitment-ageing parity (`parity/commitment-ageing`), exact decimal handling,
  BHD 3-decimal precision, negative return signing, eligible-line grain and 730/731 boundary
  behaviour are unchanged.

## Golden synthetic example (from pack `07-Delivery-and-verification.md`)

Synthetic data only; never recalculate a real published result from these samples.

- Business date used for the fixture: `2026-02-15`, time zone `Europe/London`.
- AE01 (currency AED, 2 decimals) lines aged `8 / 19 / 28 / 30 / 42 / 96` days with open
  amounts `150000.00 / 82000.00 / 23000.00 / 45000.00 / 30000.00 / 70000.00`.
- Before with `[30, 60, 90]`: `[300000.00, 30000.00, 0.00, 70000.00]`.
- Proposed change: first upper bound `30 -> 20`, giving `[20, 60, 90]` and labels
  `0-20, 21-60, 61-90, 91+`.
- After with `[20, 60, 90]`: `[232000.00, 98000.00, 0.00, 70000.00]`.
- Delta: `[-68000.00, +68000.00, 0.00, 0.00]`. Exactly two lines move (ages 28 and 30);
  every delta sums to zero and the total stays `400000.00`.
- IE01 EUR total `156000.00` remains unchanged (delta `0.00`).
- BH02 is unpublished/missing: no fabricated total (not zero).
- No common total across currencies (AED and EUR never combined).
- Boundary ages to cover: `-1, 0, 20, 21, 30, 31, 60, 61, 90, 91, 730, 731`; `-1` and `731`
  are outside the look-back window.

## Wave 2 proposed tests and files (for after approval)

- `test/rule-registry.test.js` — `age.bands` typed definition metadata, default `[30, 60, 90]`,
  validation of ordered unique whole days under 730, final interval automatic, rejection of
  empty, wrong type, fractional/negative/zero, duplicate, descending, out-of-horizon values;
  quarantine keys unchanged; no write/activation actions.
- `test/rule-resolve.test.js` — workspace/company precedence, `INHERIT`/`BASELINE`, whole-value
  replacement, effective date boundaries (`from <= D < until`), expiry/future overlap,
  shadowed overrides, immutable timeline segments, default fallback, no retroactive change.
- `test/rule-impact.test.js` — bounded server-side aggregate preview; AE01 before/after/delta
  exact strings; IE01 unchanged; BH02 missing/unpublished; boundary ages; conservation (sum of
  deltas zero, total unchanged); no cross-currency total; role/scope denial; no full row pull.
- `test/rule-publication.test.js` — applied policy/version capture in coverage, old version and
  exports keep old bounds, rollback creates linked new version, audit before/after and failure
  atomicity, `lines_truncated` false and complete line list, export >5,000 rows still 422
  `TooManyRows`, idempotency and stale preview rejection.
- Existing suites to extend after the platform contract lands:
  `test/commitment-ageing.test.js`, `test/commitment-ageing-service.test.js`,
  `test/po-ageing-key.test.js`, `test/run-now.test.js` (update line 968 together with config),
  `parity/commitment-ageing` (keep default parity and add approved variant only after approval).
- `test/fixtures/age-bands-wave2.json` and `test/age-bands-golden.test.js` — fixture invariants
  and current `[30, 60, 90]` calculator baseline; no 30->20 calculator assertion until approval.
- When guarded admin routes land: add cases to `test/admin-route-contract.test.js` for
  `rule-review`, `rule-history` and `coverage` gating/roles.
- `e2e/admin-age-bands.spec.js` (or `e2e/admin-rules.spec.js`) — feature-gated read-only
  preview/impact UI, disabled reasons, scope picker, dirty guard, keyboard/focus, 320/1440,
  dark/light, no values/reason/user IDs in URL, no activation/write without platform workflow.
- Update `test/config-consumer-contract.test.js` C2V status only when the consumer is proven and
  all seven C2V points are evidenced.

## Explicit hold

- **NO calculation changes yet.** Do not alter `config/commitment-ageing.json`,
  `load/run-now.ts`, `srv/measures/commitmentAgeing.ts`, `srv/core-commitment-ageing.ts`, parity
  or published behaviour until the owner approves this financial rule contract.
- Owner decisions still required: approval of the band model and validation bounds; metric
  revision/restatement policy for a band change; scope precedence/effective-date details;
  report label wording when bounds change; and pilot/evidence scope.
