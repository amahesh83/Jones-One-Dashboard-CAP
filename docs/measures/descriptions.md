# Descriptions

Status: **synthetic resolver; SAP text extraction and field mappings are not yet evidenced or reconciled.**

## Definition

Where a supported entity is displayed, keep its stable code and attach the SAP text for the
workspace language. Use its English SAP text when the workspace-language text is absent. If no
usable text exists, keep the code and label the description unavailable. Never substitute a
guessed or fuzzy-matched name.

Supported kinds are company, plant, purchasing organization, purchasing group, document type,
item category, material, and material group.

## Resolution contract

| Input | Behavior |
|---|---|
| Stable code | Preserved verbatim in the result and label; text is not used as a key |
| Workspace SAP-language text | Preferred when exactly one nonblank row matches kind, code and language |
| English SAP-language text | Fallback when the workspace text is absent; the language key is supplied by the evidence-backed loader |
| Missing or blank text | `description: null`, `status: unavailable`, and `<code> (Description unavailable)` |
| Duplicate workspace-language rows | Treated as ambiguous; fail unavailable without English fallback |
| Duplicate English fallback rows | Treated as ambiguous; no text is selected |
| Available text | `<code> — <description>`; result records the language actually used |

The resolver consumes normalized rows only. It does not connect to SAP, choose source tables,
construct joins, translate workspace locales to SAP `SPRAS`, or infer display text. The loader must
populate these rows only from approved, verified SAP text fields and must apply the workspace's
server-side company scope before serving company descriptions.

## Source fields and evidence

The build plan lists candidate sources for organization and material texts: T001, T001W, T001K,
T024, T024E, T161T, T163Y, T16FT, MARA, MAKT, and T023T. This is a source inventory, not field
evidence. No field names, key joins, text lengths, language codes, or client-filter behavior for
these descriptions are approved in `docs/field-evidence.md` yet. Company `T001-BUTXT` is also only
an expected source in the prior app's `backend/display_names.py`; that reference explicitly says
its field and length are pending verification. Do not wire these candidates into a SAP read until
field evidence is added.

## Tests

`test/descriptions.test.js` uses synthetic rows to cover localized preference, English fallback,
missing/blank/ambiguous text, kind and code isolation, all supported kinds, and invalid inputs.
There is no exact reference parity case for the other seven description domains; reference
`backend/display_names.py` only establishes the code-plus-name and unavailable-label behavior for
company/vendor names.

## Open points

- Verify source fields, key joins, text lengths, `MANDT` behavior, and applicable company scope in TST/QAS metadata; record them in `docs/field-evidence.md` before adding extraction code.
- Define and evidence the workspace-language-to-SAP `SPRAS` mapping and the English `SPRAS` key.
- Confirm whether duplicate matching rows should continue to be treated as ambiguous or resolved by an evidenced precedence rule.
- Reconcile company descriptions against the approved source before certification on real data.
