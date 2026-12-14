# Production deploy, smoke tests and rollback (part 3 of the go-live pack)

**Owner only.** The owner runs every command here in the production space. The recipe is the one that worked
on `jod-dev` (`jod-dev-deploy-2026-12-14.md`), with production's stricter rules. Placeholders only.

Build plan: 9.1 (deploy), 9.4 (launch checks), 7.11 (release record), 2.7 and 8.6 (recovery).

## 1. Before you start

| Check | Pass when |
|---|---|
| Part 2 checklist P1 to P10 done | All ticked |
| The release candidate is named | One commit on `main`, written down. It is the commit that passed 8.1 to 8.7 on the test build |
| The same archive | The `.mtar` you deploy is the one built from that commit and already deployed to test. If you rebuild, check its checksum against test's; if they differ, the release is a different build and needs its own checks |
| CI | `verify` is green on that exact commit |
| Owner stops | None open: no owner question on the release, no owner-only PR unmerged |
| Window | The owner has told the users, and nobody is mid-load (no load runs on a first deploy) |
| Tools | `mbt`, the `cf` CLI with the multiapps plugin, Node `24` as `.node-version` says. Use SAP Business Application Studio as on test, or the owner's laptop |
| Previous archive | Kept for rollback. On the first deploy there is none; then rollback means stopping the apps (section 6) |

## 2. Build once

Run from the repository folder at the release commit.

| Step | Command | Pass when |
|---|---|---|
| 1 | `git pull` (or check out the release commit) | `git log -1` shows the release commit |
| 2 | `npm ci` | Finishes. Always run it after a pull; a stale `node_modules` breaks the build |
| 3 | `mbt build` | Creates `mta_archives/jod_1.0.0.mtar` (about 12 MB on test) |
| 4 | Record the checksum: `sha256sum mta_archives/jod_1.0.0.mtar` (Linux or BAS) or `Get-FileHash -Algorithm SHA256 mta_archives\jod_1.0.0.mtar` (PowerShell) | A value is written in the release record (section 5) |

The archive is not committed (`.gitignore` has `mta_archives/` and `*.mtar`).

## 3. Deploy

Sign in. The one-time passcode is typed by the owner; no agent ever sees it.

```text
cf login --sso -a <CF_API_ENDPOINT> -o <PRD_ORG> -s jod-prd
cf target
```

Stop unless `cf target` shows the production org and space `jod-prd`. The test space looks the same.

```text
cf deploy mta_archives/jod_1.0.0.mtar -e deploy/prd.mtaext --version-rule ALL
```

| Rule | Why |
|---|---|
| Do **not** pipe the command to `tail` or `grep` | It hides progress and any question for about two minutes (seen on test) |
| Do **not** use `--delete-services` | It would drop `jod-db` and `jod-uaa`, and the data in `jod-db` |
| Do not answer a prompt you do not understand | Stop and read it. Watch from a second terminal with `cf mta-ops` |
| A `REPLACE_ME` left in the extension file | The deploy fails on purpose. Fix the file, run again |

Expected: about 2 minutes on test. The database deployer `jod-db-deployer` runs its task and **stops**; that
is correct (a task app).

## 4. First admin (gap GP1): the app has no user until one row exists

In production the app lets nobody in without a row in the access table, and only an enabled admin can add
rows. Nothing on `main` at `fc59c08` creates the first row. The cockpit role collections do not do it
(part 2, section 5). **Do not go live until one of these is settled.**

| Option | What | Good | Bad |
|---|---|---|---|
| A. One-off insert by the owner | In HANA Database Explorer, open the `jod-db` container and insert one row for **each** named admin, role `admin`, enabled | No code change, no real id in git | Manual, not audited by the app, written down by hand |
| B. Seed data in the deploy | A code change that deploys the first admin rows (Codex Backend's `db/`) | Repeatable | Real ids would land in git unless they come from the extension file. A code change needs its own review |
| C. A bootstrap action driven by `jod.admins` | A code change that lets a listed named admin create themselves once | No manual SQL | Changes the authorisation rule (owner-only: it widens who can act) |

Suggested: **A for the first go-live** and ask Codex Backend whether B or C is wanted for later. Option A, as
SQL for the owner to run in the container's Database Explorer. The table name is expected to be
`JOD_ACCESS_APPUSERS`; check the name in the explorer first, and the `ROLE` value must be the lower-case word.

```sql
-- one row per named admin; <ADMIN_USER_ID_n> is the exact id from jod.admins. Placeholders only.
INSERT INTO "JOD_ACCESS_APPUSERS" ("USER_ID", "ROLE", "ENABLED") VALUES ('<ADMIN_USER_ID_1>', 'admin', TRUE);
INSERT INTO "JOD_ACCESS_APPUSERS" ("USER_ID", "ROLE", "ENABLED") VALUES ('<ADMIN_USER_ID_2>', 'admin', TRUE);
SELECT "USER_ID", "ROLE", "ENABLED" FROM "JOD_ACCESS_APPUSERS";   -- expect exactly two rows
```

Write down who ran it and when; the app's audit trail does not hold this insert. Every person added after
that is added by an admin in the app, which does audit it.

## 5. Smoke tests on the empty app

Run **right after the deploy, with no data loaded and no user except the two admins.** All must pass.
Record pass or fail and the time. Never write a user's name or id in the record.

| # | Test | How | Pass when |
|---|---|---|---|
| S1 | Apps up | `cf apps` | `jod-approuter` and `jod-srv` started 1/1; `jod-db-deployer` stopped |
| S2 | Database task | `cf tasks jod-db-deployer` | Latest task SUCCEEDED |
| S3 | Services | `cf services` | `jod-db` (hana, hdi-shared) and `jod-uaa` (xsuaa, application) listed |
| S4 | Not signed in | Open the route in a private window | Redirected to the company sign-in page, no loop, no `redirect_uri` error |
| S5 | Sign in as an admin from a company device | Sign in | Reaches the app, no error page |
| S6 | Server answers | Open `/odata/v4/information/` | 200 with data. (A Viewer route; 403 here means no access row: part 3, section 4) |
| S7 | Admin routes for an admin | Open `/odata/v4/settings/` and `/odata/v4/audit/` | Both answer |
| S8 | A person with **no** row is refused | Sign in as a test user who has no row | 403 on every route |
| S9 | A **disabled** person is refused at once | Disable a test user in the app, reload | 403 immediately, without signing out |
| S10 | A non-admin cannot reach admin routes | Sign in as a viewer | 403 on `/odata/v4/settings/` and `/odata/v4/audit/` |
| S11 | Company scope | Give a viewer one company, then check a second company | The second company's rows are not returned, not even the count |
| S12 | Names hidden | Viewer opens a page with supplier names | Names hidden (decision 14) |
| S13 | Outside device refused | Open the route from a device that is neither on the network nor managed | Refused by Conditional Access |
| S14 | Sign out | `/do/logout` | Ends on the logout page and the next request asks for sign-in |
| S15 | Production mode | S8 is the real proof: a person with no row is refused. Also read the start in `cf logs jod-srv --recent` | The server started in the production profile (expected; CAP's start lines name the profile, not checked here). `deploy/prd.mtaext` sets no `jod.access` and no mock user |
| S16 | No secret in the logs | `cf logs jod-srv --recent` | No token, password or connection string |
| S17 | Screens | Open `/` | The dashboard shows (gap GP3; Codex V2 owns the fix) |

S11 and S12 need synthetic or real rows; run them again after the first load (part 4). If a test user is
needed for S8 to S12, the owner adds and then removes it through the app so the audit trail records both.

## 6. Roll back

| What went wrong | Action | Data? |
|---|---|---|
| The new app is broken, the database is fine | Redeploy the **previous** archive's application modules only: `cf deploy <previous>.mtar -e deploy/prd.mtaext --version-rule ALL -m jod-srv -m jod-approuter` (rule from `setup/README.md`). The database is not touched | None changed |
| Wrong numbers are live | Roll that measure back one step in the admin snapshots page or `/odata/v4/snapshots/` (`rollbackMeasure`). Nothing is deleted. Check the other measures are on the same load | Published pointer moves; raw rows stay |
| A load is bad and not yet published | Do not publish. Make a **new** load. A staged load cannot be staged again (`nightly-run-gaps.md`) | None live |
| The very first deploy fails or is unsafe | Stop the apps: `cf stop jod-approuter` then `cf stop jod-srv`. Fix. Do not delete `jod-db` or `jod-uaa` without an owner decision | None |
| Database damage or lost data | Instance recovery of the **whole** HANA Cloud instance, run by the BTP admin. It rewinds every app on the instance (open item O1). Not a one-container restore | Loses everything after the recovery point |
| Anyone suspects a leak | Stop `jod-approuter`, tell the owner, keep the logs, rotate every credential that could be involved | |

The compatibility rule that makes the first row safe: every database change must work with the previous app
version (`setup/README.md`, "Database changes and recovery"). If a release breaks it, the PR said so and
carries a written, tested undo; check that **before** you deploy.

## 7. Release record (build plan 7.11, owner approves production)

Fill this in and keep it with the owner's records. Put **only** counts and pass or fail in the repository,
never amounts, names, ids or the real route.

| Field | Value |
|---|---|
| Release id and date | |
| Commit (full SHA) | |
| Archive checksum (SHA-256) | |
| Same archive as the one deployed to test | Yes or no, and the test deploy date |
| `verify` result on that commit | |
| Reviewer verdicts (security 8.1, accessibility 8.2, performance 8.3, release candidate 8.7) | pass or fail each |
| DPIA status (8.4) | Approved on <date> |
| Recovery drill (8.6) | Done on <date>, restore time measured |
| Extension file used | `deploy/prd.mtaext` (kept local; not attached) |
| Deploy start, end, duration | |
| Database task result | |
| Smoke tests S1 to S17 | pass or fail each |
| Approver | The owner |
| Rollback target (archive checksum) | |
