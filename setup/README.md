# First steps

## Owner, once

1. **Actions spending limit:** GitHub, Settings, Billing and plans, set a monthly limit for Actions.
2. **Second laptop:** run `claude-config\sync-repos.ps1`; it clones this repository to
   `Documents\Codex\projects\Jones-One-Dashboard-CAP`.
3. **Reference repository:** keep `Jones IT Procurement Dashboard` cloned and at commit `0446c82`
   or later; parity cases are taken from it.

## Node, on each laptop

`.node-version` holds the Node version for both CI and local work. To get it, once per laptop:

```powershell
winget install Schniz.fnm
```

Then in each new PowerShell window, from the repository folder:

```powershell
fnm env --use-on-cd --shell powershell | Out-String | Invoke-Expression
```

```powershell
fnm install; fnm use; node -v
```

Then `npm ci`. CI (`verify`) took about 20 seconds on 2026-12-11; keep it under 5 minutes.

## Database changes and recovery

Every database change must work with the app version before it, so the app can go back without
touching the data.

- Add tables, views, and columns that are optional or have a default. Do not drop, rename or retype
  anything in the release that stops using it; remove it in a later one.
- A change that cannot meet this needs its undo written and tested before it merges, and the pull
  request says so.
- To roll back the app, deploy only the application modules of the previous archive and leave the
  database as it is: `cf deploy <previous>.mtar -e <subaccount>.mtaext --version-rule ALL -m jod-srv -m jod-approuter`.
- The extension file for each subaccount starts from `deploy/test.mtaext.example` or
  `deploy/prd.mtaext.example`. Copy it to `deploy/<subaccount>.mtaext` (git ignores that name),
  fill in the placeholders, and keep the real copy off GitHub.
- To roll back published numbers, point the measure back to its previous version. Nothing is deleted.

Recovering lost data means recovering the whole HANA Cloud instance, not one container. The test
instance `vob-hana-dev` is shared with Jones Vendor Onboarding (decision 21), so a recovery rewinds
that app too: agree it with its owner first. The practice run is step 8.6 and the BTP admin runs it.

## First build PR: project skeleton (any tool)

1. `cds init` with CAP Node.js and TypeScript, pinning the versions Jones Vendor Onboarding uses
   (`@sap/cds` 10.2.2, `@cap-js/hana` and `@cap-js/sqlite` 3.1.2, Node 24).
2. Add npm scripts `lint`, `typecheck`, `test`, `parity`, `build`, `e2e`, and commit the lockfile.
3. Move `setup/ci.yml` to `.github/workflows/ci.yml`. The required check is the job `verify`.
4. Add `mta.yaml`, `xs-security.json` (role collections `JOD_Viewer`, `JOD_Admin`) and `approuter/`,
   modelled on Vendor Onboarding, with this app's own names.
5. Empty `db/`, `srv/`, `app/dashboard/`, `app/admin/`, `load/`, `test/` with one passing test.

Not in this PR: any SAP or BTP connection, and any real deployment.

## Second build PR: Invoiced on synthetic data

Follow `docs/measures/invoiced.md` and `parity/README.md`.
