# Redeploy to `jod-dev`: pre-flight checklist

Paper only, written 14 Dec 2026 on `main` `c037248`; state pointer updated 16 Dec 2026 (section 1). Built from
`docs/runbooks/jod-dev-deploy-2026-12-14.md` (what happened last time), `deploy/test.mtaext.example`,
`srv/bootstrap.ts` and the issue #58 handover. Nothing was run.
**Unverified** marks anything recalled. No ids, hosts or secrets here; the real values stay in the git-ignored
`deploy/test.mtaext` on the owner's machine.

**The owner redeploys.** Claude does not. **No redeploy or rerun without Mahesh's explicit go** (issue #58
Claude→OpenCode handover, 16 Dec 2026, §4: ask the owner for go before any redeploy or run; Codex is paused, so
there is no other release gate). Deploying production is a separate owner-only runbook
(`production-deploy-and-rollback.md`).

## 1. Current state (dated pointer, 16 Dec 2026)

This section used to list the PRs merged since the 14 Dec deploy. That snapshot is stale and is not kept up to
date here. **Current state lives in issue #58, Claude→OpenCode handover §1 table (16 Dec 2026), plus this runbook
set** (`cf-task-run.md`, `end-to-end-test-day.md`, `pre-run-checklist.md`, `oracle-as-control-source.md`).
**Redeploy target = `origin/main` at go time**: the exact head SHA current when Mahesh gives the go; record that
SHA in section 7. The 14 Dec deploy record itself stays a dated historical record and is not rewritten here.

## 2. Before you start

| # | Check | Pass when |
|---|---|---|
| 1 | Mahesh's explicit go names the head SHA to deploy (no redeploy or rerun without it) | You deploy that exact SHA — `origin/main` at go time — not a later "latest main" |
| 2 | Required `verify` is green on that SHA | On GitHub |
| 3 | You have the previous archive kept (`jod_1.0.0.first-deploy.mtar` and the 14 Dec one) | Both files exist in `mta_archives/` in BAS |
| 4 | `cf` login is current for the right org and space | `cf target` shows `jod-dev`. Passcode is pasted by you |
| 5 | `deploy/test.mtaext` exists, git-ignored, on your machine | `git status` does not list it |
| 6 | **Hand-made access rows are fixed.** Any admin or company row typed by hand into `JOD_ACCESS_APPUSERS` or `JOD_ACCESS_USERCOMPANIES` is lower-cased or deleted | Otherwise a mixed-case row counts as "an admin exists", the bootstrap does nothing and nobody can sign in (record, section "What is still open") |
| 7 | You know the exact sign-in user id the token carries (`user_name`) for the two admins | Typed from your own identity provider record, not from memory. Letter case is ignored |

## 3. Fill `deploy/test.mtaext`

**Go day: reuse the real, git-ignored file. Never overwrite it from `deploy/test.mtaext.example`** (a fresh copy
from the template would lose the live admins, `jod.load` and `execution` settings the file already holds — issue
#58 handover §4). Start from the example only when creating the file for the first time. For the test subaccount,
a first-time fill is:

| Setting | Value | Notes |
|---|---|---|
| `jod-srv` property `CDS_CONFIG` | `{"jod":{"admins":["[ID1]","[ID2]"],"super_admins":["[ID1]","[ID2]"]}}` | The two named admins (decisions 26 and 29). `super_admins` must also be in `admins` or the app logs a warning and they never become admins |
| `jod-approuter` `host` | **Leave out** if the route was set by the first deploy | The 14 Dec record left host and `database_id` unset so the live route and binding stay as they were. Setting them risks a new route or a new binding. **Unverified** whether the template's placeholders can simply be deleted: keep the 14 Dec file's shape |
| `jod-db` `database_id` | Same: leave as the 14 Dec file had it | The shared instance is `vob-hana-dev` (decision 21) |
| Instances | `1` each | As before |
| `jod-srv` property `cds_jod_environment` | `Development` | The environment name the screens show (AUD-45). Its own property beside `CDS_CONFIG`. Unset, no name is shown. **Production: leave it out.** Never put it in `mta.yaml`, which every environment shares |

Do not paste the filled file into chat, a PR or a ticket.

Also for the first end-to-end data test: add the `jod.load` setting from `oracle-as-control-source.md` to the same
`CDS_CONFIG` object (one JSON object holding `jod.admins`, `jod.super_admins` and `jod.load`). Without it a run
loads and builds but publishes nothing, because there are no outside totals to check against.

### Go-day verification of the real `deploy/test.mtaext` (do this before deploying)

Verify the real git-ignored file on your machine. **Never paste its contents** into chat, a PR or a ticket, and
never overwrite it from the `.example` to "fix" it — edit the real file in place if a check fails.

- [ ] The file exists and is git-ignored: `git status` does not list `deploy/test.mtaext`.
- [ ] `CDS_CONFIG` is **one JSON object** holding `jod.admins` and `jod.super_admins` (every `super_admins` id
  also in `admins`), `jod.load.controls`, and `"execution": "task"` inside `jod.load` (the go-day setting, issue
  #58 handover §4).
- [ ] `jod.load.measures` is **absent** (no restrictive subset), **or** lists every measure you intend the run or
  rebuild to build. The deployment list is a hard limit, not a default: a caller can narrow it, never widen it,
  and `srv/run-service.ts` (lines 51–53) rejects any asked measure that is not in it with "That measure is not
  enabled for runs in this deployment".
- [ ] Safe way to inspect the deployed settings without exposing secrets: run
  `bash scripts/bas/25-check-config.sh`. It prints `jod.load`, whether `controls` is present and the `execution`
  mode, with admin ids replaced by a count; it never prints `cf env` output (which holds the database password).
  Use it instead of pasting `cf env` output anywhere.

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
