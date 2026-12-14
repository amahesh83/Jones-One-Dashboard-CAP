# Step 2.1 proof: how the app's `jod-db` container reaches the QAS source

Paper only, written 14 Dec 2026 on `main` `c037248`. Nothing here was run. Everything marked **Unverified** is
recalled from general knowledge of SAP HANA Cloud and HDI, not read from SAP's documents (`help.sap.com` cannot be
opened from the agent environment). Step 2.1 exists to turn each of those into a proven fact.
No credential, host name, address or user id is in this file; placeholders are in `[SQUARE BRACKETS]`.

Owner-only steps (anything on the shared instance as `DBADMIN`, anything that stores a password, `cf` commands and
deploys) are marked **Owner**. Code and `db/` files are Codex Backend's lane; `mta.yaml` is also Codex V2's file
(the `/` fix), so a change there is agreed on issue #58 first.

## 1. What exists today

| Thing | State | Basis |
|---|---|---|
| App container | `jod-db`, plan `hdi-shared`, bound to `jod-srv` and `jod-db-deployer` | Verified in `mta.yaml` |
| Any way for that container to read outside itself | **None.** No user-provided service, no `.hdbgrants`, no synonym, no `.hdbvirtualtable` in the repo | Verified by search |
| Remote source `ECC_QAS` | Built by `DBADMIN` on the shared `vob-hana-dev`, ABAP adapter, Streaming Read off | `docs/critical/` guide, `dp-agent-readiness.md` D5 |
| Virtual tables and real pilot tables | In schema `JOD_PILOT` (throwaway), plus the `T024` test table in the `DBADMIN` schema | `qas-fy2025-source-counts` §5 to §7 |
| Pilot pattern that worked | virtual table, then `INSERT ... SELECT` into a real column table, one literal-filter slice at a time, as a database user with rights on both | Verified by the 14 Dec pilot |
| Build plan 2.1 wording | "cross-container access or one app per source, proven with two disposable containers; choice recorded" | `docs/build-plan.md` line 157 |

The pilot ran as a database user, not from the app. The app's runtime user inside an HDI container normally sees only
its own container, so the question is how to give it exactly the reads it needs and nothing else (**Unverified**: that
default is how I remember HDI isolation; the proof below checks it).

## 2. Options

| | A. Source schema outside HDI, read through synonyms | B. Virtual tables inside `jod-db` | C. Separate source container `jod-qas`, read from `jod-db` |
|---|---|---|---|
| Shape | A dedicated database user owns schema `[SRC_SCHEMA]` with the virtual tables. `jod-db` gets synonyms and `SELECT` through a grantor service | `.hdbvirtualtable` files deployed with the app. The deployer's owner user needs the privilege to create virtual tables on the remote source | A second HDI container holds the virtual tables. `jod-db` is granted read on it through a grantor |
| Closest to the pilot | **Yes** | No | No |
| New moving parts | One database user, one user-provided service, one grants file, synonyms | A grantor that holds a remote-source privilege; virtual-table files for 20 tables, including slash names | Everything in A, plus a second container and deploy |
| Risk | The grantor user is a standing credential with grant rights (keep it narrow) | The ABAP adapter's virtual tables with slash names (`/SAPPCE/...`) in design-time files are **unproven**; a wrong file fails the whole database deploy | Two deploys to keep in step |
| Matches decision 12 (`jod-<source>` container targets) | No | No | **Yes** |

**Recommendation for the first test: prove A first.** It is the pilot's pattern with the fewest new parts, and a
failed proof costs one disposable container. C is the shape the plan's wording and decision 12 point to; if A proves
out, moving the same synonyms to a source container later is a small change. The choice is recorded by whoever owns
step 2.1 (Codex Backend) in `docs/decisions.md`, not here.

## 3. The proof, with disposable objects (about half a day, **Unverified** estimate)

Use `T001` (client 300, 25 rows, `docs/qas-fy2025-source-counts-2026-12-14.md` §1) because it is tiny and cannot
load the agent.

| # | Step | Who | Pass when |
|---|---|---|---|
| 1 | Create the dedicated source-owner database user and schema `[SRC_SCHEMA]`. If `dp-agent-gap-closure.md` §5.2 step 10 is done, reuse that user | Owner | The user can sign in; no other user is touched |
| 2 | As that user, create the virtual table `V_T001` on the remote source in `[SRC_SCHEMA]` (Database Explorer, Create Virtual Object, as in Guide §11.2). The remote source may need a privilege on it for this user; add only the privilege a failing statement names | Owner | `SELECT COUNT(*) FROM "[SRC_SCHEMA]"."V_T001" WHERE MANDT = '300'` returns **25** |
| 3 | Create a **grantor** database user. Give it `SELECT ... WITH GRANT OPTION` on that one table only. Not on the schema, not on all tables | Owner | `SYS.GRANTED_PRIVILEGES` for that user shows one object privilege |
| 4 | Create a disposable HDI container `jod-proof` (`hana`, `hdi-shared`) on the same instance, and a user-provided service `[GRANTOR_SERVICE]` holding the grantor user's credentials. **The owner types the password into the `cf` prompt or the cockpit form, never into a file or chat** | Owner | `cf service [GRANTOR_SERVICE]` shows it |
| 5 | Add to a throwaway copy of the database module: a grants file that names `[GRANTOR_SERVICE]` and the one table, and a synonym for it. Take the file format from SAP's HDI reference for `.hdbgrants` and `.hdbsynonym`: **I have not copied it here because I cannot confirm the exact keys.** A wrong file makes the deploy fail, so it cannot grant anything by mistake | Codex Backend | Deploy of `jod-proof` succeeds |
| 6 | From a tiny test job running as the container's runtime user, read the synonym and insert the 25 rows into a real table in the container | Codex Backend | Count **25**, inserted by the runtime user |
| 7 | **Negative test.** Try to read a table the grantor was *not* given (for example `V_T024`, if created) from the container | Codex Backend | Refused |
| 8 | **Two-source test (the plan's wording).** Create a second disposable schema and container, repeat 3 to 6, and show the first container cannot read the second source | Owner and Codex Backend | Refused across sources |
| 9 | Remove the proof: drop `jod-proof`, the user-provided service, the grantor user and `V_T001`. Record the result in `docs/decisions.md` (counts and names of objects only) | Owner | `SYS.USERS` and `cf services` no longer list them |

**Evidence to write down** (no values): the option chosen, the count seen in steps 2 and 6, the refusal text from step 7,
and the exact SAP statement or doc page that settled each **Unverified** item below.

## 4. Unverified items this proof must settle

| Item | Why it matters |
|---|---|
| Whether reading a virtual table through a synonym needs any privilege on the *remote source*, or only `SELECT` on the virtual table | Decides how narrow the grantor can be |
| Whether the runtime user can run `INSERT ... SELECT` with a literal `WHERE` pushed down through the ABAP adapter exactly as the pilot's user did | The loader's slice pattern depends on push-down (owner rule 14 Dec, `qas-fy2025` §7). Compare the row count and the elapsed time with the pilot's rate for the same table |
| Whether a slash-named table (`/SAPPCE/TDPC20`) works through a synonym | The three DPC tables are in RAW |
| Whether the deployer user (the one `jod-db-deployer` runs as) needs the grant, or only the runtime user | Decides which user the grants file names |
| Whether a database restart or an HDI redeploy drops the grants | A nightly run that stops working after every deploy is a defect |
| Statement for the remote-source privilege (recalled, check the SQL reference): `GRANT CREATE VIRTUAL TABLE ON REMOTE SOURCE "[REMOTE_SOURCE]" TO [USER];` | Only needed if option B is tried |

## 5. How this is tested in CI

Grants, synonyms and remote sources do not exist in the CI database (SQLite, synthetic). CI cannot prove any of this.
The proof in section 3 **is** the test, and its evidence is the record. After the choice is made, add one test that
checks the repository holds no credential and that the grants file names only the allowed tables (a text check,
no database needed).

## 6. After the proof

| Next | Owner |
|---|---|
| Step 3.2 loader writes through the proven route, one slice at a time | Codex Backend |
| `jod-db-deployer` and `mta.yaml` carry the grantor service reference. **`mta.yaml` also belongs to Codex V2 for the `/` fix: agree on #58 before editing** | Codex Backend, with Codex V2 |
| Production gets its own source user, grantor and remote source (`production-data-cutover.md` §3), never the test ones | Owner |
| `JOD_PILOT` is dropped once the loader is live (owner rule, 14 Dec) | Owner |
