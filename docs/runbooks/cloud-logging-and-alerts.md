# Run events, memory figures and alerts (SAP Cloud Logging)

Status: code is in the repo (this PR). **Nothing is created on BTP.** The steps in section 3 are the owner's: they create a service instance and a binding, which is a change on the platform. Items marked **Unverified** are from memory of SAP's documentation and must be checked in the BTP cockpit or help.sap.com before relying on them.

## 1. What the app now writes

**One JSON line per step on stdout** (only when `NODE_ENV=production`, or `JOD_EVENTS=on`; `JOD_EVENTS=off` silences it). The Cloud Foundry Node.js buildpack sets `NODE_ENV=production` by default, but that is **Unverified for this app until the first event line is seen**; if no `jod_event` line appears, set `JOD_EVENTS=on` with `cf set-env jod-srv JOD_EVENTS on` (and in `test.mtaext`/the task launcher's environment, so a redeploy keeps it). Field `jod_event` names the step. Every line also has `level`, `ts`, `instance` and, while a run is active, `run_id`, `load_id`, `phase`, `table`, `slice`, `measure`. Code: `load/events.ts`. No row data, amounts or names are ever in an event: only counts, table and measure names, ids and short reasons.

| `jod_event` | When | Extra fields |
|---|---|---|
| `app.start` | The app starts | `pid`, `node` |
| `run.start` | A run begins (inline or CF task) | `year`, memory |
| `run.heartbeat` | Every minute of a running run | memory |
| `run.heartbeat-failed` | A beat could not be written (warn) | `reason` |
| `run.lost-lock` | Another process took the run over (error) | |
| `run.slice` | A load slice finished | `table`, `slice`, `seq`, `loaded_rows`, `seconds`, memory |
| `run.measure` | A measure finished | `measure`, `status`, `version`, `seconds`, memory |
| `run.end` | A run ended. Level: info published, warn partial, error failed | `status`, `problem` (300 chars), `seconds`, `published`, `measures`, memory |
| `run.crash` | The process stops on an uncaught error (written first, synchronously, to **stderr**) | `origin`, `reason` (one line, no stack), memory |

Memory fields: `rss_mb` (resident set now), `heap_mb`, `peak_rss_mb` (highest since the process started). The app has 512 MB (`jod-srv`): `rss_mb` approaching 480 is the warning sign.

**The same memory figures are kept in the database**, so they survive without a log service:

| Where | Column | Meaning |
|---|---|---|
| `jod.load.LoadProgress` | `rss_mb` | Resident MB when each slice finished |
| `jod.load.RunMeasures` | `rss_mb`, `peak_rss_mb`, `seconds` | At the end of each measure |

Reading them (for example in the HANA database explorer, as the schema owner): the biggest slice and the biggest measure of a run.
```sql
SELECT TABLE_NAME, SLICE_LABEL, RSS_MB FROM "JOD_LOAD_LOADPROGRESS" WHERE LOAD_ID = '<load id>' ORDER BY RSS_MB DESC LIMIT 10;
SELECT MEASURE, STATUS, SECONDS, RSS_MB, PEAK_RSS_MB FROM "JOD_LOAD_RUNMEASURES" WHERE RUN_ID = '<run id>' ORDER BY PEAK_RSS_MB DESC;
```
The screens do not show these (no screen change in this PR).

## 2. Alerts to create (once logs reach Cloud Logging)

Each is a monitor on the field `jod_event` (and `level`). Times are for the nightly run.

| Alert | Condition | Why |
|---|---|---|
| Crash | any `run.crash` | The process died on an uncaught error |
| Crash loop | 4 or more `app.start` within 15 minutes | The app keeps restarting |
| Failed or partial run | `run.end` with `status` not `published` | Nothing, or not everything, went live |
| Lost lock | any `run.lost-lock` | Two processes ran at once; one stopped |
| No heartbeat | a `run.start` with no `run.heartbeat` for 5 minutes and no `run.end` | A run that died without a crash line (hard kill). Needs an alert that looks for a missing event; see the note below |
| Stale progress | no `run.slice` for 10 minutes during the load phase | A stuck source read |
| Memory | `run.slice` or `run.measure` with `rss_mb` of 450 or more | Close to the 512 MB limit |
| Failed launch | **no `run.start` by 03:00 on a nightly run day** | The launcher (Job Scheduling or a manual `cf run-task`) did not start the job |

Note: "something did not happen" alerts are harder than "something happened". **Unverified:** whether the OpenSearch alerting plug-in in Cloud Logging offers a "no documents" trigger; if not, the same two checks can be made from the database (`Runs` row with `status = 'running'` and `heartbeat_at` older than 5 minutes; no `Runs` row today) by the nightly job's own monitoring. The app already marks such a run `failed` within about 6 minutes by itself (sweeper, PR 157), so the database always ends up telling the truth even with no alert.

## 3. What the owner has to do (nothing here is done)

| # | Step | Where |
|---|---|---|
| 1 | Check the entitlement: **SAP Cloud Logging** (service `cloud-logging`, plan `standard`: **Unverified**, read the exact names in the cockpit service marketplace) for the Cloud Foundry space of `jod-srv` | BTP cockpit, global account, Entitlements |
| 2 | Create the instance, for example `cf create-service cloud-logging standard jod-logging` (parameters such as retention are optional; **Unverified**) | `cf` CLI, the space of `jod-srv` |
| 3 | Bind it: `cf bind-service jod-srv jod-logging` then `cf restage jod-srv` (a restart alone does not pick up a new binding) | `cf` CLI |
| 4 | Open the Cloud Logging OpenSearch dashboard and check a line `{"jod_event":"app.start",...}` arrives as separate fields (**Unverified:** that JSON lines from stdout are split into fields by the binding) | Service key / dashboard URL from the instance |
| 5 | Create the monitors in section 2 and a notification channel (e-mail) | OpenSearch dashboards, Alerting |
| 6 | Say who gets the e-mails, and who starts the nightly launcher (`docs/runbooks/cf-task-run.md`, PR 160) | owner |

**mta.yaml is not touched.** A binding made with `cf bind-service` is outside the MTA descriptor, so a later `cf deploy` or `mbt` redeploy **may drop it** (**Unverified**: check with `cf services` after the next redeploy). The permanent fix is a resource and a `requires:` entry in `mta.yaml`; that file is Codex V2's, so it is asked for on issue #58 and not changed here. Roughly:
```yaml
resources:
  - name: jod-logging
    type: org.cloudfoundry.managed-service
    parameters: { service: cloud-logging, service-plan: standard }
modules:
  - name: jod-srv
    requires: [ { name: jod-logging } ]
```

## 4. If Cloud Logging is not available yet

The database already holds the memory figures (section 1), the run result and the crash reason (`Runs.problem`, one short line), and the sweeper fails a dead run by itself. What is lost without a log service is search over time, the crash line after the platform drops old logs (`cf logs --recent` keeps only a few lines), and the e-mails. Until it exists, stream the log to a file during a test run: `cf logs jod-srv > run.log`.
