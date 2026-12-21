# Step 2.1: let the app's database container read the SAP source

Written 14 Dec 2026 by Claude (`claude-sonnet-5-5`). **Owner runs every step here that touches the database or `cf`.**
Agents never type or see a password. No host, user id or password is in this file; `<angle brackets>` are values you fill in.

## 1. What this gives, in plain words

| Today | After this runbook |
|---|---|
| The app's container `jod-db` sees only itself. The pilot ran as `DBADMIN`, not as the app. | The app's loader can read the QAS source through one remote source, and (fallback) the throwaway schema `JOD_PILOT`. Read only. |

| Piece | Where | What it does |
|---|---|---|
| Grantor user `JOD_SRC_GRANTOR` | You create it as `DBADMIN` (section 3) | A small database user that may hand out exactly two things: create virtual tables on `ECC_QAS`, and read `JOD_PILOT`. It owns no data. |
| Grantor service `jod-qas-grantor` | You create it with `cf cups` (section 4) | Holds that user's name and password for the deployer. **You type the password; no file or chat ever has it.** |
| `db/src/source/qas-remote-source.hdbgrants` | In git | At deploy, gives the container's object owner `CREATE VIRTUAL TABLE` on `ECC_QAS` only. |
| `db/src/source/pilot-schema-fallback.hdbgrants` | In git | At deploy, gives the object owner and the app's runtime user `SELECT` on the grantor's schema (`JOD_PILOT`). Delete this file when `JOD_PILOT` is dropped. |
| `db/src/source/SRC_*.hdbvirtualtable` (24 files) | In git | One virtual table per table the loader reads (`SRC_T001` ... `SRC_LFA1`, the list in section 1a). `SRC_T001` is the proof table (25 rows in client 300). |
| `mta.yaml` | In git | Gives the database deployer the grantor service (and names the target container). Nothing else sees it. |

**Naming for the loader:** relations the loader reads are called `SRC_<SAP table>` with slashes dropped (`SRC_EKPO`, `SRC_SAPPCE_TDPC20`). All 24 are deployed together (list below). If the database deploy fails on one of them, delete that file and redeploy; the others do not depend on it. Slash-named tables (`SRC_SAPPCE_TDPC20/21/01`) are the likeliest to fail in a design-time file, because only the SQL form was proven in the pilot.

**1a. The 24 relations:** T001, TCURX, TCURF, TBSL, T074T, BKPF, BSEG, RBKP, RSEG, RBCO, BSIK, BSAK, BSID, BSAD, MSEG, SAPPCE_TDPC20, SAPPCE_TDPC21, SAPPCE_TDPC01, EKBE, EKKO, EKPO, EKKN, EKET, LFA1 (the loader thread's list, 14 Dec; EBAN and FAGLFLEXA are not needed yet).

## 2. Order matters (read first)

1. **Do not merge the PR before sections 3 and 4 are done.** `mta.yaml` points at a service that must already exist; if it does not, the next `cf deploy` stops with a missing-service error.
2. The DP Agent must be **running** when the database deploys, because creating the `SRC_` tables asks the agent for the table's columns (expected behaviour, not tested here). Do the deploy before you move the agent, or after it is up on the VM.
3. Claude does not deploy. After the merge, no redeploy or rerun happens without Mahesh's explicit go (issue #58
   Claude→OpenCode handover, 16 Dec 2026, §4).

## 3. As `DBADMIN` in Database Explorer (instance `vob-hana-dev`)

```sql
-- 3.1 The grantor user. You type the password here, in the editor, and nowhere else.
CREATE USER JOD_SRC_GRANTOR PASSWORD "<typed by the owner>" NO FORCE_FIRST_PASSWORD_CHANGE;
ALTER USER JOD_SRC_GRANTOR DISABLE PASSWORD LIFETIME;   -- technical user; see note A

-- 3.2 Exactly two things, each grantable onward (the deployer passes them to the container's object owner)
GRANT CREATE VIRTUAL TABLE ON REMOTE SOURCE "ECC_QAS" TO JOD_SRC_GRANTOR WITH GRANT OPTION;   -- note B
GRANT SELECT ON SCHEMA "JOD_PILOT" TO JOD_SRC_GRANTOR WITH GRANT OPTION;

-- 3.3 Check: expect three rows: the two grants below plus CREATE ANY on the user's own schema JOD_SRC_GRANTOR (every new user gets that; seen on 14 Dec)
SELECT GRANTEE, OBJECT_TYPE, SCHEMA_NAME, OBJECT_NAME, PRIVILEGE, IS_GRANTABLE
  FROM SYS.GRANTED_PRIVILEGES WHERE GRANTEE = 'JOD_SRC_GRANTOR';
```

| Note | Status |
|---|---|
| A. `NO FORCE_FIRST_PASSWORD_CHANGE` and `DISABLE PASSWORD LIFETIME` | **Recalled** from the HANA SQL reference, not read from SAP Help. If a statement errors, use the error text; do not widen any privilege. |
| B. `GRANT CREATE VIRTUAL TABLE ON REMOTE SOURCE ... WITH GRANT OPTION` | The statement shape (without `WITH GRANT OPTION`) is shown in SAP's blog "Create Virtual Table in HDI"; `WITH GRANT OPTION` is **recalled**. SAP's HDI deployer text says the owner needs privileges that a granting user passes on, so the user must hold them grantable. |

If `SYS.GRANTED_PRIVILEGES` shows anything beyond those three rows, stop and tell Claude.

## 4. In a terminal with `cf` (space `jod-dev`)

```
cf target -s jod-dev
cf cups jod-qas-grantor -p "user,password,schema" -t hana
```

`cf` asks for each value. Enter `JOD_SRC_GRANTOR`, the password from 3.1, and `JOD_PILOT`. (Prompting for values is **recalled** `cf` behaviour; if your `cf` version does not prompt, create the same service in the BTP cockpit under Cloud Foundry, Services, User-Provided, and type the three values and the tag `hana` there. Never put the password in a command line or a file.)
`host`, `port` and `certificate` are not needed (SAP's `@sap/hdi-deploy` README, since version 3.0.0; this project uses version 5).
Check: `cf service jod-qas-grantor` lists it.

## 5. After the merge and deploy: the proof

| # | Check | Who | Pass when |
|---|---|---|---|
| 1 | The deploy log shows the grants file processed and no "insufficient privilege" error. If it fails, run `CALL SYS.GET_INSUFFICIENT_PRIVILEGE_ERROR_DETAILS('<guid from the error>', ?)` and paste the result (not a password) into the PR | Owner | Deploy succeeds |
| 2 | In Database Explorer, open the `jod-db` container and run `SELECT COUNT(*) FROM "SRC_T001" WHERE MANDT = '300'` | Owner | **25** (matches `docs/qas-fy2025-source-counts-2026-12-14.md` section 1) |
| 3 | The loader's first run reads `SRC_T001` **as the app's runtime user** (the real test: step 2 runs as the owner's tool user, not the app) | Claude (loader PR), owner runs | 25 rows inserted by the app |
| 4 | Negative test: the runtime user cannot read a table the grantor was not given, e.g. `SELECT COUNT(*) FROM "JOD_PILOT"."<a table>"` is allowed only because of the fallback grant; any other schema must be refused | Claude (loader PR) | Refused |

Unverified until step 3: whether the runtime user may read a virtual table in the container with no extra privilege on the remote source (recalled: yes, `SELECT` on the table is enough). If step 3 says no, send the error text and Claude adjusts the grants file; it will not guess wider grants.

## 6. Undo

| Want | Do |
|---|---|
| Stop the app reading the source | Remove the files from `db/src/source/`, redeploy (a removed grants file does not revoke by itself), then as `DBADMIN`: `REVOKE ... FROM` the object owner, or drop the container user's access with a `.hdbrevokes` file |
| Remove the grantor | `cf delete-service jod-qas-grantor`, and as `DBADMIN`: `DROP USER JOD_SRC_GRANTOR;` |
| `JOD_PILOT` is dropped (owner rule 14 Dec) | First delete `pilot-schema-fallback.hdbgrants` and redeploy. **Then change the service's `schema` to one that still exists** (the grantor's own schema, `JOD_SRC_GRANTOR`): `cf uups jod-qas-grantor -p "user,password,schema" -t hana` (three prompts, you type the password). The deploy tool runs `SET SCHEMA` on that value when it logs on as the grantor (read in `@sap/hdi-deploy` 5.7.0), so a dropped schema would stop every deploy. Only then drop `JOD_PILOT` |

## 7. Production

Production gets its **own** grantor user, service and remote source, created by the owner (`production-data-cutover.md` section 3). Never reuse these.
