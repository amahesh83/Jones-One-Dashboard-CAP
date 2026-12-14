# Redeploy to `jod-dev`: pre-flight checklist

Paper only, written 14 Dec 2026 on `main` `c037248`. Built from `docs/runbooks/jod-dev-deploy-2026-12-14.md` (what
happened last time), `deploy/test.mtaext.example`, `srv/bootstrap.ts` and the merged PRs below. Nothing was run.
**Unverified** marks anything recalled. No ids, hosts or secrets here; the real values stay in the git-ignored
`deploy/test.mtaext` on the owner's machine.

**The owner redeploys.** Claude does not. Go only after Codex V2 posts READY FOR REDEPLOY on issue #58 for the
head you will deploy. Deploying production is a separate owner-only runbook (`production-deploy-and-rollback.md`).

## 1. What this deploy brings (merged since the 14 Dec 16:00 deploy at `3a5c9c6`)

| Change | PR | What you will see |
|---|---|---|
| Dashboard served at `/` (App Router root) | #112 | `/` shows the dashboard instead of `Cannot GET /` |
| Role collections renamed `JOD_Viewer`, `JOD_Analyst`, `JOD_Technical`, `JOD_Admin`; scopes keep `DASH_*` | #111 | New collections appear in the cockpit; old `DASH_*` ones may stay (delete by hand). In production the app's own access table, not these, decides roles |
| First-admin bootstrap and super-admin scope | #118 | At start-up the ids in `jod.admins` become enabled admins, once and audited |
| Admin pages and services (settings, snapshots, feeds, information) | #93 to #110 | New admin screens; empty data until a load exists |

Open and not part of this deploy: PR #122 (settings change/reset UI, draft).

## 2. Before you start

| # | Check | Pass when |
|---|---|---|
| 1 | Codex V2's READY FOR REDEPLOY comment names the head SHA | You deploy that exact SHA, not "latest main" |
| 2 | Required `verify` is green on that SHA | On GitHub |
| 3 | You have the previous archive kept (`jod_1.0.0.first-deploy.mtar` and the 14 Dec one) | Both files exist in `mta_archives/` in BAS |
| 4 | `cf` login is current for the right org and space | `cf target` shows `jod-dev`. Passcode is pasted by you |
| 5 | `deploy/test.mtaext` exists, git-ignored, on your machine | `git status` does not list it |
| 6 | **Hand-made access rows are fixed.** Any admin or company row typed by hand into `JOD_ACCESS_APPUSERS` or `JOD_ACCESS_USERCOMPANIES` is lower-cased or deleted | Otherwise a mixed-case row counts as "an admin exists", the bootstrap does nothing and nobody can sign in (record, section "What is still open") |
| 7 | You know the exact sign-in user id the token carries (`user_name`) for the two admins | Typed from your own identity provider record, not from memory. Letter case is ignored |

## 3. Fill `deploy/test.mtaext`

Start from `deploy/test.mtaext.example`. For the test subaccount:

| Setting | Value | Notes |
|---|---|---|
| `jod-srv` property `CDS_CONFIG` | `{"jod":{"admins":["[ID1]","[ID2]"],"super_admins":["[ID1]","[ID2]"]}}` | The two named admins (decisions 26 and 29). `super_admins` must also be in `admins` or the app logs a warning and they never become admins |
| `jod-approuter` `host` | **Leave out** if the route was set by the first deploy | The 14 Dec record left host and `database_id` unset so the live route and binding stay as they were. Setting them risks a new route or a new binding. **Unverified** whether the template's placeholders can simply be deleted: keep the 14 Dec file's shape |
| `jod-db` `database_id` | Same: leave as the 14 Dec file had it | The shared instance is `vob-hana-dev` (decision 21) |
| Instances | `1` each | As before |

Do not paste the filled file into chat, a PR or a ticket.

Also for the first end-to-end data test: add the `jod.load` setting from `oracle-as-control-source.md` to the same
`CDS_CONFIG` object (one JSON object holding `jod.admins`, `jod.super_admins` and `jod.load`). Without it a run
loads and builds but publishes nothing, because there are no outside totals to check against.

## 4. Build and deploy (BAS terminal, same commands as the 14 Dec record)

| # | Command | Watch for |
|---|---|---|
| 1 | `git pull` | A GitHub device-authorisation tab: you approve it |
| 2 | Move any untracked `approuter/package-lock.json` aside before the pull (now tracked) | A blocked pull |
| 3 | `npm ci` | Always after a pull: stale `node_modules` caused `ERR_MODULE_NOT_FOUND` last time |
| 4 | `mbt build` | About 10 s; archive about 12 MB |
| 5 | `cf deploy mta_archives/jod_1.0.0.mtar -e deploy/test.mtaext --version-rule ALL` | **Do not pipe to `tail`**: it hides progress and any question. About 2 minutes |

## 5. After the deploy

| # | Check | Pass when |
|---|---|---|
| 1 | `cf apps` | `jod-approuter` and `jod-srv` started; `jod-db-deployer` stopped (task app) |
| 2 | `cf tasks jod-db-deployer` | Latest task **SUCCEEDED** (this is the HDI deploy; a failure here means the new tables are not there) |
| 3 | `cf logs jod-srv --recent` | `Bootstrap: made 2 named admin(s) from jod.admins` (wording from `srv/bootstrap.ts` line 44) and no warning that `jod.admins` is empty |
| 4 | Sign in as an admin in a fresh browser session | `/` shows the dashboard; no redirect loop |
| 5 | `/odata/v4/information/` | 200, not 403 |
| 6 | **Do not rely on a cockpit role collection.** In production the app takes roles only from its own access table (`srv/access.ts`: roles in the token are ignored). The cockpit collections are still needed to let the user through the App Router (**Unverified**: whether the router needs any collection at all; the 14 Dec sign-in worked and reached CAP). If a screen answers 403 for an admin, the cause is the access table, not the cockpit | Verified in `srv/access.ts` lines 4 to 9 and 28 to 29 |
| 7 | A second user with only a viewer collection | Sees only the companies given to them |
| 8 | Screens with no data | Show the empty or "no data" state, not zeros (README rule 6). There is **no data** until a load is published |

## 6. If it goes wrong

| Symptom | First move |
|---|---|
| Database deploy task fails | Do not retry blindly. Read `cf logs jod-db-deployer --recent`. The earlier objects are untouched (deploys are additive) and `setup/README.md` states the rule that every database change must work with the previous app version (not checked for these changes) |
| Nobody can sign in with a role | Section 2 check 6 or 7: wrong id or a leftover mixed-case row. Fix the id, redeploy; do not hand-edit tables beyond lower-casing |
| `/` still `Cannot GET /` | The deployed archive is older than #112: check the head you built |
| App will not start | Redeploy the previous archive: `cf deploy mta_archives/<previous>.mtar -e deploy/test.mtaext --version-rule ALL`. **Unverified** that the older archive runs against newer tables; the tables only add |

## 7. Record it

A one-off record like the 14 Dec file is enough until step 7.11 exists: head SHA, archive name and size, task result,
the checks above. No ids, hostnames or passcodes.
