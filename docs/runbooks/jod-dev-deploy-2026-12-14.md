# Test deploy to `jod-dev`: record of 14 Dec 2026 (build plan step 2.3)

Evidence record. No hostnames, ids, passcodes or credentials are written here. The owner ran the
deploy from SAP Business Application Studio (BAS); the agent drove the terminal in the owner's signed-in
browser. Synthetic build only: no SAP system was touched.

## Short answer

The app **was already deployed once** to the test space on 11 Dec 2026 (first deploy). This record is
the **second deploy**, of current `main`, on 14 Dec 2026. The app is up and the App Router sends an
unsigned user to the sign-in page.

| Item | Value |
|---|---|
| Space | Test subaccount, Cloud Foundry space `jod-dev` (decision 2). The target was checked before deploying |
| Code deployed | `main` at `3a5c9c6` (merge of PR #107). `main` has moved on since (PR #108 and later) |
| Built with | `mbt` 1.2.47 on Node 24.22.2 (repository pins 24.22.3; no engine problem seen) |
| Archive | `jod_1.0.0.mtar`, 12.3 MB. The first-deploy archive was kept beside it as `jod_1.0.0.first-deploy.mtar` |
| Extension file | `deploy/test.mtaext` (git-ignored): one instance per app and an empty `jod.admins` list. No route host and no `database_id` were set, so the live route and database binding stay as the first deploy made them |
| Command | `cf deploy mta_archives/jod_1.0.0.mtar -e deploy/test.mtaext --version-rule ALL` |

## Timings (UTC, 14 Dec 2026)

| Step | Time taken |
|---|---|
| `npm ci` | 3 s |
| `mbt build` | 9 s |
| `cf deploy` (15:59 to 16:01) | 2 min 2 s |
| Database deploy task on `jod-db-deployer` | Started 16:00:20, SUCCEEDED |

## State after the deploy

| Thing | State |
|---|---|
| `jod-approuter` | started, 1 of 1 |
| `jod-srv` | started, 1 of 1 |
| `jod-db-deployer` | stopped (a task app: runs the database deploy, then stops). Task 1 ran 11 Dec 07:06 UTC (first deploy), task 2 ran 14 Dec 16:00 UTC |
| Services | `jod-db` (hana, plan `hdi-shared`) and `jod-uaa` (xsuaa, plan `application`) kept. `--delete-services` was not used |
| MTA | `jod` version 1.0.0 (same version number, redeployed under `--version-rule ALL`) |
| Approuter, not signed in | Answers and redirects to the XSUAA login page ("Welcome to Jones Applications Non-Prod"). No redirect loop and no `redirect_uri` error, so the PR #13 fix holds |
| `jod-srv` called directly, no token | HTTP 404 on `/` (CAP serves no page at `/`; expected, see the PR #13 review) |
| Signed-in check | Works. Role check refuses with 403 (no role yet); `/` has no screen. See "Sign-in result" |

## Sign-in result

**Sign-in works. The user is not yet allowed in, and the screens are not served.** The owner signed in through the company identity provider on 14 Dec 2026 (about 16:03 UTC).

| Check (after sign-in) | Result | What it means |
|---|---|---|
| `GET /` on the approuter | `Cannot GET /` | Expected, not a fault: the deployed build has no screen to serve at `/` (see below) |
| `GET /odata/v4/information/` | 403: "User ... is lacking required roles: [DASH_Viewer]" | Sign-in and the token reached CAP, which named the signed-in user and refused for lack of a role. Authentication works; authorisation has no role yet |

| Finding | Owner of the next step |
|---|---|
| The user has no role collection. `xs-security.json` defines four (`DASH_Viewer`, `DASH_Analyst`, `DASH_Technical`, `DASH_Admin`), so the subaccount should list them after this deploy | Owner: assign a role collection to the user in the subaccount cockpit, then sign in again |
| The screens are not part of the deployable app. `npm run build` runs `build:app` (`app/dashboard/build.js`) but the deploy serves no `index.html` at `/` | Codex V2 (screen wiring). Not changed here; `build.js` and `index.html` are left alone |

## What is still open on step 2.3

| Item | Who |
|---|---|
| Assign a role collection to the owner's user, then check that `/odata/v4/information/` answers with data (Viewer) | Owner (the agent never enters credentials or changes roles) |
| Serve the screens from the deployed app (so `/` shows the dashboard) | Codex V2 |
| `xs-security.json` redeploy for the four roles (PR #90). The `jod-uaa` update ran in this deploy, but whether the new roles show in the subaccount is not checked here | Owner, subaccount cockpit |
| Renamed after this deploy (14 Dec follow-up): the four role collections and role templates are now `JOD_Viewer`, `JOD_Analyst`, `JOD_Technical`, `JOD_Admin`. The scopes inside keep the `DASH_*` names, so the 403 message above still names `DASH_Viewer`. After the next deploy the old `DASH_*` role collections may stay in the subaccount; delete them in the cockpit and assign a `JOD_*` one | Owner, subaccount cockpit |
| `jod.admins` is empty, so nobody can be made admin through the app yet | Owner: give the real sign-in ids in `jod.admins` and `jod.super_admins`, then redeploy a build that has the start-up bootstrap (issue 116, PR #118) with a filled `deploy/test.mtaext`. Until then nobody can sign in with a role. **Before deploying that build:** lower-case or delete any admin or company rows typed by hand into `JOD_ACCESS_APPUSERS` / `JOD_ACCESS_USERCOMPANIES`. The app now looks ids up in lower case, and a mixed-case row would still count as "an admin exists", so the bootstrap would do nothing and nobody could match that row |
| A repeatable record per release (step 7.11) | Later. This file is a one-off |

## What went wrong on the way (so the next run is faster)

| Symptom | Cause and fix |
|---|---|
| `cf` commands said "Authentication has expired" | The cf login lapses. Run `cf login --sso -a <api endpoint> -o <org> -s jod-dev`. The one-time passcode must be pasted by the owner |
| `git pull` in BAS opened a GitHub device-authorisation tab | The BAS clone uses HTTPS and needs a fresh GitHub sign-in. The owner approves it |
| An untracked `approuter/package-lock.json` would have blocked the pull | `main` now tracks that file (PR #88). Move the local copy away before pulling |
| `mbt build` failed with `ERR_MODULE_NOT_FOUND` in `npm run build` | `node_modules` was from the old commit. Run `npm ci` after every pull |
| `cf deploy ... \| tail` showed nothing for two minutes | Piping hides progress, including any question. Run it without `tail`, or watch from a second terminal with `cf mta-ops` |

## Not changed by this deploy

| Rule | State |
|---|---|
| Production | Untouched. Only `jod-dev` was targeted |
| Shared HANA instance | Only the app's own HDI container `jod-db` was updated by the deploy task |
| Credentials | None in git, in this file or in logs |
