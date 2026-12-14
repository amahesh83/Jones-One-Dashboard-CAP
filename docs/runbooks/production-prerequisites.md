# Production prerequisites (part 2 of the go-live pack)

Owner and BTP/identity admin do all of this. No agent signs in to the production subaccount. Every
value in angle brackets or `REPLACE_ME` is a placeholder; the real values stay on the owner's machine.
Screen and menu names follow SAP's cockpit and may differ slightly on your version.

Build plan steps: 0.2, 0.4, 0.8, 0.13, 2.4, 2.5.

## 1. Subaccount and space

| Item | Value | Source |
|---|---|---|
| Subaccount | A **separate production subaccount**, not the test one | Decision 2 |
| Cloud Foundry org | `<PRD_ORG>` | Owner |
| Cloud Foundry space | `jod-prd` | Decisions 2 and 12 |
| Region and API endpoint | `<CF_API_ENDPOINT>` (same region as test unless the owner says otherwise) | Owner |
| Space developers | The owner, plus the named BTP admin. **No agent account** | `AGENTS.md`, "Owner only" |
| Names the deploy creates | `jod-srv`, `jod-approuter`, `jod-db-deployer`, services `jod-db` and `jod-uaa` | `mta.yaml`, decision 12 |

## 2. Entitlements (build plan 0.2, 0.13)

Ask for these on the production subaccount. Quantities are for the owner and the BTP admin to size; the
app's own memory asks are in `mta.yaml` (`jod-srv` 512 MB, `jod-approuter` 256 MB; the database
deployer is a short task and is stopped when idle).

| Service (cockpit name) | Plan | Needed by | Note |
|---|---|---|---|
| Cloud Foundry Runtime | `MEMORY` | the three apps | About 1 GB while deploying, less after. Add headroom for a second instance later |
| SAP HANA Cloud | the owner's sized plan | the database | Size from the load benchmark (part 4). Instance, not container |
| SAP HANA Schemas & HDI Containers | `hdi-shared` | `jod-db` | The deploy creates the container; no manual HDI step |
| Authorization and Trust Management Service | `application` | `jod-uaa` (XSUAA) | The deploy creates it from `xs-security.json` |
| Destination and Connectivity | | not used by `mta.yaml` at `fc59c08` | Build plan 0.2 lists them. The DP Agent route does not go through them. Entitle only if a later step needs them |

Stop if an entitlement is missing: `cf deploy` fails at service creation. Check with
`cf marketplace` in the `jod-prd` space before the first deploy.

## 3. HANA Cloud instance and the HDI target (build plan 0.13)

| Check | Pass when | Who |
|---|---|---|
| Instance exists and is **running** | Shown as running in HANA Cloud Central | BTP admin |
| Instance is **mapped to the `jod-prd` org and space** | Instance mapping lists the production org and space | BTP admin |
| Instance id noted for `database_id` | You have the instance GUID. It goes only in `deploy/prd.mtaext` | Owner |
| Allowed connections | Not "all IP addresses". BTP plus the one outgoing address of the managed DP Agent host, and nothing else. Do **not** copy the test setting (deviation D1) | BTP admin, owner |
| Backups | Automatic backup is on and its retention is written down | BTP admin |
| Dedicated or shared | Own instance, or a written arrangement with the other app's owner (open item O1 in part 1) | Owner |
| HDI container | **Not created by hand.** `cf deploy` creates `jod-db` (hana, plan `hdi-shared`) in the instance named by `database_id` | Deploy |

With `database_id` left as the placeholder GUID the deploy fails on purpose. The test deploy set no
`database_id` and the platform chose a mapped instance. For production, **name the instance**: a second
instance mapped to the space later cannot then be picked up by mistake.

## 4. Sign-in (build plan 0.4, 2.4)

| Item | Setting | Who |
|---|---|---|
| Trust configuration | Production subaccount trusts the company identity provider `<COMPANY_IAS_TENANT>` (Cloud Foundry: Security, Trust Configuration). The login page users see is the company's, as on test | Identity admin |
| Default identity provider | Not offered to users. Users must not be able to sign in with the platform's default identity provider (assumption; confirm with the security team) | Identity admin |
| Redirect URI | Comes from `mta.yaml` (`~{jod-approuter-api/app-url}/**`). Check it after the first deploy. Only if a custom domain is added later, add its `/**` to the `jod-uaa` configuration | Owner |
| Conditional Access (decision 14, risk R15) | Entra allows the app only from the company network or VPN, or from a company-managed device | Identity admin, security team |
| Id the app sees | Whatever the token gives as the user id. **Not yet confirmed** for the production provider (open item O3). The test 403 message names the signed-in user: use that exact text as the id format | Owner |

**Proof needed (0.4 "done when"):** a test user signs in from the company network and from a managed
device; a device that is neither is refused. Record pass or fail only, not the user's name.

## 5. Role collections and access (build plan 0.8, 2.4, 2.5, 7.1)

There are **two layers**. Do both, and know which one is the gate.

| Layer | What it is | Created by | Gate in production? |
|---|---|---|---|
| Role collections in the cockpit: `JOD_Viewer`, `JOD_Analyst`, `JOD_Technical`, `JOD_Admin` (scopes inside are `DASH_*`) | Platform roles in the token | The deploy creates them from `xs-security.json` | **No, by reading `srv/access.ts`.** In production the app ignores the token's roles and takes them from the table. Confirm with one test on `jod-dev` (gap GP2) |
| Row in `jod.access.AppUsers` (role `viewer`, `analyst`, `technical` or `admin`, `enabled`) plus rows in `jod.access.UserCompanies` | The app's own access table, read on every request | Admins in the app (7.1). The **first** admin: see part 3, "First admin" | **Yes.** No row, or `enabled` false, means no role and 403 on every route |

Rules to keep:

- No default access. Nobody is added until the owner says so.
- At least one enabled admin at all times; nobody changes their own role (7.1).
- The `admin` role can be given only to ids in `jod.admins` (decision 26). Those two people, and only
  they, read the whole audit trail.
- Role order for a person: `viewer` < `analyst` < `technical` < `admin`; each includes those below it.
- The old `DASH_*` role collections may remain in a subaccount that had them before the rename. The
  production subaccount never had them, so nothing to delete.
- Whether to also assign the `JOD_*` role collection to each person is open item O4. Until it is decided,
  do not assign more than the owner and the two admins, to keep one clear list.

## 6. `deploy/prd.mtaext`: the values to fill in

Start from `deploy/prd.mtaext.example` (placeholders already in it). Copy to `deploy/prd.mtaext`, which git
ignores. **Never commit it, paste it into a PR or chat, or give it to an agent.** The example's own header
says the same.

| Where in the file | Placeholder in the example | Fill with | Notes |
|---|---|---|---|
| `ID` | `jod-prd` | leave | Extension id; extends `jod` |
| `jod-srv`, `instances` | `1` | `1` for launch | Raise later only after load testing (8.3) |
| `jod-srv`, `CDS_CONFIG` | `REPLACE_ME_ADMIN_USER_ID_1`, `REPLACE_ME_ADMIN_USER_ID_2` | The two named admins' exact sign-in ids | A JSON string. If left, nobody can be made admin through the app. Never put a password here |
| `jod-approuter`, `instances` | `1` | `1` for launch | |
| `jod-approuter`, `host` | `REPLACE_ME_ROUTE_HOST` | The route host chosen with the company | Unique in the CF region. Lower case, digits and hyphens only; upper case and underscore are refused |
| `jod-db`, `config.database_id` | `00000000-0000-0000-0000-000000000000` | The production HANA Cloud instance id (a GUID) | Section 3 |

Anything not in the file uses `mta.yaml`'s defaults. Do not add a secret, key, token or password: the file is
for addresses and ids only. Do **not** set `jod.access` (the app reads production as "table" mode anyway) and
do not set any test sign-in or mock-user setting.

Checks before the deploy (the owner, on their own machine):

| Check | How | Pass when |
|---|---|---|
| No placeholder left | Search the file for `REPLACE_ME` and for the all-zero GUID | Neither found |
| Right target | `cf target` shows `<PRD_ORG>` and space `jod-prd` | Exact |
| Not committed | `git status` shows no `deploy/prd.mtaext` | Not listed |

## 7. Prerequisite checklist

Tick each before part 3. "Done by" is a name and date, kept outside the repository if it is personal.

| # | Item | Pass when | Done by |
|---|---|---|---|
| P1 | Production subaccount and org exist; space `jod-prd` exists | `cf target` works for the owner | |
| P2 | Entitlements granted | `cf marketplace` lists `hana`, `xsuaa` | |
| P3 | HANA Cloud instance running, mapped, backups on | Section 3 | |
| P4 | Allowed connections are narrow | Not "all IP addresses" | |
| P5 | Trust to the company identity provider | Test sign-in reaches the app's login | |
| P6 | Conditional Access refuses an outside device | Recorded pass or fail | |
| P7 | The two admin ids known | Copied from a test sign-in message | |
| P8 | `deploy/prd.mtaext` filled, kept local | Section 6 checks | |
| P9 | First-admin method chosen (gap GP1) | Part 3, "First admin" | |
| P10 | Previous-version archive kept (none on the first deploy) | Part 3, "Rollback" | |
