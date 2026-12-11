# First steps

## Owner, once

1. **Actions spending limit:** GitHub, Settings, Billing and plans, set a monthly limit for Actions.
2. **Second laptop:** run `claude-config\sync-repos.ps1`; it clones this repository to
   `Documents\Codex\projects\Jones-One-Dashboard-CAP`.
3. **Reference repository:** keep `Jones IT Procurement Dashboard` cloned and at commit `0446c82`
   or later; parity cases are taken from it.

## First build PR: project skeleton (any tool)

1. `cds init` with CAP Node.js and TypeScript, pinning the versions Jones Vendor Onboarding uses
   (`@sap/cds` 10.2.2, `@cap-js/hana` and `@cap-js/sqlite` 3.1.2, Node 24).
2. Add npm scripts `lint`, `typecheck`, `test`, `parity`, `build`, `e2e`, and commit the lockfile.
3. Move `setup/ci.yml` to `.github/workflows/ci.yml`. The required check is the job `verify`.
4. Add `mta.yaml`, `xs-security.json` (roles `DASH_Viewer`, `DASH_Admin`) and `approuter/`,
   modelled on Vendor Onboarding, with this app's own names.
5. Empty `db/`, `srv/`, `app/dashboard/`, `app/admin/`, `load/`, `test/` with one passing test.

Not in this PR: any SAP or BTP connection, and any real deployment.

## Second build PR: Invoiced on synthetic data

Follow `docs/measures/invoiced.md` and `parity/README.md`.
