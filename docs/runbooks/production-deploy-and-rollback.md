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

## 4. First admin (gap GP1, fixed by issue 116 and decision 29)

The app lets nobody in without a row in the access table, and only an enabled admin can add rows. Since
decision 29 the app makes the first admins itself, so there is **no manual insert**. This applies only to a
build that contains this change (PR #118): check that it is in the deployed archive before relying on it.

One-time set-up, in the git-ignored extension file for the environment (`deploy/test.mtaext` or `deploy/prd.mtaext`):

| Setting (inside `CDS_CONFIG`) | Put here | Why |
|---|---|---|
| `jod.admins` | The two named admins' sign-in ids, exactly as the token's `user_name` (letter case is ignored) | At start-up, while no enabled admin exists, the app creates these people as enabled admins and writes one audit row each, by `system:bootstrap` |
| `jod.super_admins` | The same two ids | While they are enabled admins they see every company code in the live data, including codes added later, with no company rows to keep up |

Steps:

1. Fill both lists in the extension file (copy from `deploy/*.mtaext.example`). The real ids stay in that file only,
   never in git, an issue or a pull request.
2. Deploy. On start-up the log shows `Bootstrap: made 2 named admin(s) from jod.admins`.
3. Sign in as one of them. Open `/odata/v4/access-admin/Users`: both rows show, role `admin`, enabled.
4. From then on, people are added in the app by an admin, which audits it.

What to expect:

| Situation | Result |
|---|---|
| Restart, or a redeploy, with an enabled admin present | Nothing changes. A person an admin removed or turned off is **not** added back |
| An id on the list does not match the token's `user_name` | The person gets 403 and nothing is logged for them. Read the exact value from the token or the BTP cockpit and correct the list |
| `jod.admins` is empty and there is no enabled admin | Log warning `jod.admins is empty`; nobody can sign in |
| An id is in `jod.super_admins` but not in `jod.admins` | Log warning; that person can never be an admin. Add them to both lists |
| Every admin was lost (for example rows deleted by hand) | The next start puts the named admins back and audits it, with what was there before |
| An id is taken off `jod.super_admins` and the app is redeployed | The person stays an admin but holds only the companies given to them, from the next request |
| No data is published yet | A super admin has no companies to see: company screens answer 403 "No company access" until the first load is published. Admin screens work |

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
| Wrong numbers are live | Roll that measure back one step in the admin snapshots page or `/odata/v4/snapshots/` (`rollbackMeasure`). Nothing is deleted, and `republishMeasure` on the same service undoes it until another version is published. Check the other measures are on the same load | Published pointer moves; raw rows stay |
| A load is bad and not yet published | Do not publish. Make a **new** load. A staged load cannot be staged again (`nightly-run-gaps.md`) | None live |
| The very first deploy fails or is unsafe | Stop the apps: `cf stop jod-approuter` then `cf stop jod-srv`. Fix. Do not delete `jod-db` or `jod-uaa` without an owner decision | None |
| Database damage or lost data | Instance recovery of the **whole** HANA Cloud instance, run by the BTP admin. It rewinds every app on the instance (open item O2). Not a one-container restore | Loses everything after the recovery point |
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
