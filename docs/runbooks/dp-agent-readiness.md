# DP Agent readiness: QAS connected, remaining checks and clean-up

For the owner to run alone. Every SAP connection is owner-only (`AGENTS.md`). Agents do not run any of it.
Status (2026-12-14): **QAS is connected.** The owner built the agent, registered the ABAP adapter and
created a remote source to QAS client 300 on the shared `vob-hana-dev` instance (decision 21). One
virtual table (`T024`, purchasing groups) returned rows. The full build record is the critical
document [`docs/critical/ECC_QAS_to_HANA_Cloud_Connection_Guide.md`](../critical/ECC_QAS_to_HANA_Cloud_Connection_Guide.md).
Screen and menu names follow SAP's guides and may differ on your version.

**The plan changed.** This runbook first assumed a TST pilot and then a QAS repeat. The owner connected
**QAS first and not TST** (the owner's choice; decision 18 puts the first load on QAS). Steps 3 and 4 below are
now the QAS checks; TST is optional and comes last (step 5).

| Step | State on 2026-12-14 | Evidence |
|---|---|---|
| 0 Written answers | Not recorded here. The guide shows Basis gave the QAS client, a technical user and the network path | Guide sections 2.2, 5.1, 13 |
| 1 Host | **Deviates:** the agent runs on a laptop, not a managed server | Guide section 14 |
| 2 Allowed connection | **Deviates:** set to all IP addresses on the shared instance | Guide sections 13, 14 |
| 3 Agent and adapter | **Done:** agent connected, `ABAPAdapter` registered | Guide sections 8, 9 |
| 4 QAS bounded checks | **Started:** remote source `ECC_QAS` created, `T024` virtual table returns client 300 rows. `T001` count, push-down check and B1 metadata list not done | Guide sections 10, 11 |
| 5 TST | Not done. Same blank-row fault expected until Streaming Read is switched off on that remote source | Guide section 14 |

### Deviations to close, in this order

Click-by-click steps for D1 to D7, with done and stop criteria: [`dp-agent-gap-closure.md`](dp-agent-gap-closure.md).

These worked to prove the pipe. They break rules in this runbook or in `docs/sap-access.md`. All are
owner or Basis actions (owner-only in `AGENTS.md`); agents record them and do not touch them.

| # | Deviation | Rule it breaks | Why it matters | Who | Close by |
|---|---|---|---|---|---|
| D1 | Allowed connections on `vob-hana-dev` set to **all IP addresses** | Step 2 "Stop if ... needs allow all addresses" | The shared instance also runs Jones Vendor Onboarding. The database now accepts connection attempts from any address. Credentials are still needed, but this is wider than step 2 allows | Owner | Replace with the company's outgoing IP address, keeping every old entry. Check Vendor Onboarding still opens |
| D2 | Agent runs on a laptop with a changing address | Step 1 "A managed server that stays on, not a laptop" | The agent stops when the address changes, with an error that does not say why. No nightly run (3.3) can rely on it | Owner, Basis | Move to a managed server before step 3.2 |
| D3 | ECC technical user is broadly authorised in QAS | Rules: "Read only", "A read-only SAP user" | A test shortcut. Not acceptable once real rows are read | Basis | Narrow with an ST01 trace (guide section 5.2); record the exact authorisations |
| D4 | Passwords were shared during the build (`DBADMIN`, the two agent users) | `AGENTS.md`: no credentials outside SAP's own screens | The guide says they were shared during setup (section 14) | Owner | Rotate all three |
| D5 | The remote source and virtual table were created with `DBADMIN`; the virtual table sits in the `DBADMIN` schema | Step 3 "Do not use the app's own database user" | Mixes test objects with the instance admin and the shared instance | Owner | Create a dedicated user and schema (`JOD_PILOT`), re-create there, drop the old table |
| D6 | The company's web filter certificate was imported into this one agent | None (works) | Every new agent hits the same wall | IT security | Ask for `*.hanacloud.ondemand.com` on the bypass list |
| D7 | Names differ from this runbook (`ECC_QAS`, not `JOD_QAS_ECC`) | Naming only | Final names are settled in build plan 2.1 | Owner | Rename when 2.1 is decided |

**Earliest date.** The build plan assumes SAP is frozen until 2027-01-15 and puts the install and the
read users from 2027-01-18 (steps 0.6, 0.11). Steps 0 and 1 can be done before then.

## Rules for every step

| Rule | Meaning |
|---|---|
| Read only | A read-only SAP user. Never a write, never PRD |
| Client 300 | TST and QAS client 300 only |
| Small reads | 200 rows routinely, 500 at most, filtered by client and key |
| Nothing copied | No replica, no subscription, no flowgraph, no load job |
| Tables only | No extractors or ODP objects. SAP Note 3255746 restricts ODP over RFC for third parties |
| Passwords | You type them into SAP's own screens. Never into chat, a file or this repository |
| Repository | Only table names, field names, row counts and pass or fail |
| Shared database | `vob-hana-dev` also runs Jones Vendor Onboarding. Add to it; never remove or replace a setting, never restart it for this |
| Stop | On any unexpected popup, warning or authorisation message: stop, note the message, do not click through |

## Step 0: get written answers first (build plan 0.5)

Send these to Basis and keep the replies.

| Question | Answer |
|---|---|
| Which server will run the DP Agent, and who looks after it? | |
| Which DP Agent version? Check SAP Note 2419138 for the current minimum | |
| Which Java runtime? Is SAP JCo needed for the ABAP adapter, and which version? | |
| Which SAP release and notes does the ABAP adapter need? | |
| Network path to TST and QAS: application server, instance number, ports, SAProuter or load balancing | |
| Is SNC (encrypted RFC) required? | |
| Is a Cloud Connector needed for this, and which location? | |
| One agent for TST and QAS, or one each? | |
| Does the licence or contract allow this use? (SAP Note 3255746) | |
| Read-only TST and QAS users, and their exact authorisations (SAP's guides name `S_RFC`, `S_TABU_NAM`, `S_BTCH_JOB` as a starting point) | |

**Done when** every row has an answer. **Stop if** the contract answer is no, or Basis will not allow
the adapter. There is no direct-database fallback (decision 5); it becomes a new decision (step 0.7).

## Step 1: DP Agent host compatibility

1. Open SAP's [Product Availability Matrix](https://support.sap.com/pam) (S-user sign-in). Search
   `SAP HANA smart data integration 2.0` and note the supported operating systems.
2. On the proposed server (Windows), open PowerShell and run:

```powershell
Get-CimInstance Win32_OperatingSystem | Select-Object Caption,Version,OSArchitecture,TotalVisibleMemorySize
```

```powershell
Get-PSDrive C | Select-Object Used,Free
```

3. In HANA Cloud Central, copy the SQL endpoint of `vob-hana-dev` (host and port, normally 443).
4. Test both directions from the server, with your real values in place of the `<...>` parts:

```powershell
Test-NetConnection <hana-cloud-host> -Port 443
```

```powershell
Test-NetConnection <sap-application-server> -Port <rfc-port-from-basis>
```

| Verify | Pass when |
|---|---|
| Operating system | Listed in the PAM, 64-bit |
| Memory and disk | Meet SAP's installation guide, confirmed by Basis |
| Machine | A managed server that stays on, not a laptop |
| Rights | You or Basis can install as administrator, and there is a service account |
| Network | Both tests show `TcpTestSucceeded : True` |

**Done when** all rows pass. **Stop if** any fails; raise it with Basis before installing anything.

## Step 2: allow the server to reach the database

1. BTP cockpit, test subaccount, open **SAP HANA Cloud Central**.
2. `vob-hana-dev`, **Manage Configuration**, **Connections** (allowed connections).
3. Write down the current setting. Add the server's outgoing IP address. Keep every existing entry.

**Done when** the old entries are all still there and the new address is added. Check that Vendor
Onboarding still opens. **Stop if** the change would replace entries or needs "allow all addresses".

## Step 3: install and connect the agent

1. Create or choose HANA users with system privileges `AGENT ADMIN`, `ADAPTER ADMIN` and
   `CREATE REMOTE SOURCE`. Do not use the app's own database user.
2. SAP Software Download Center: **Installations & Upgrades**, **H**, **SAP HANA SDI**, **SAP HANA SDI
   2.0**, **HANA DP AGENT 2.0**. Download the version from step 0 and extract it.
3. Right-click `hdbsetup.exe`, **Run as administrator**, **Install new SAP HANA Data Provisioning
   Agent**. Give a unique agent name, the install folder and the service account.
4. In Windows **Services**, check the agent service is running.
5. If Basis said JCo is needed, copy its files into the agent's `lib` folder and restart the service.
6. In Command Prompt (not PowerShell), with your install folder:

```bat
set DPA_INSTANCE=C:\usr\sap\dataprovagent
%DPA_INSTANCE%\bin\agentcli.bat --configAgent
```

7. Choose **SAP HANA Connection**, **Connect to SAP HANA Cloud via JDBC**, encrypted `true`. Enter the
   host, port and agent admin user. Set up the agent messaging user when asked.
8. In the same tool: **Adapter Registration**, **Register Adapters**, `ABAPAdapter`.
9. In Database Explorer, run:

```sql
SELECT * FROM SYS.M_AGENTS;
SELECT * FROM SYS.ADAPTERS;
```

**Done when** the agent shows as connected and `ABAPAdapter` is listed. **Stop if** it needs a change
to the database instance itself (size, restart, feature switch): check the effect on Vendor Onboarding first.

**Done on 2026-12-14 on QAS.** When you repeat this on a managed server (D2), follow the owner's guide,
not the short list above. It covers four things that stopped the build and gave misleading errors:

| Trap | What you see | Guide section |
|---|---|---|
| Windows service will not start under a domain account | Return code 1068, though both dependencies run | 6.5 |
| Company web filter breaks the secure connection | `certificate_unknown`, `PKIX path building failed`; looks like a database fault | 7.4 |
| Missing `OPERATOR` on user group `DEFAULT` for the agent admin user | The tool refuses to create the messaging user | 4.4 |
| Streaming Read switched on | Browsing returns one blank row and no error | 10.3 |

## Step 4: QAS bounded checks, the smallest read-only proof

The remote source to QAS client 300 exists (named `ECC_QAS`). These checks finish the proof. They read
only: no replica, no subscription, no flowgraph, no load job.

1. Do D5 first if you can: a dedicated HANA user with `CREATE REMOTE SOURCE`, and an empty schema
   `JOD_PILOT` (proposed) for this test only. Re-create the remote source with that user, and enter the
   QAS user's password yourself. **Do not retry a wrong password**: SAP locks users after a few attempts.
2. Open the remote source, find table `T001`, **Create Virtual Table** in `JOD_PILOT` as `V_T001`.
   Check the name it proposes: it uses the description, not the table name (guide section 11.2).
3. Run:

```sql
SELECT COUNT(*) FROM JOD_PILOT.V_T001 WHERE MANDT = '300';
SELECT TOP 200 BUKRS, WAERS FROM JOD_PILOT.V_T001 WHERE MANDT = '300' ORDER BY BUKRS;
```

4. Run **Explain Plan** on the second query. The client filter must be in the statement sent to SAP.
5. The count must match the 25 company codes seen on QAS 300 (`docs/sap-access.md`, section 5). A
   different number is not an error by itself: record it and find out why before going on.
6. For each table in permission batch B1 (build plan 0.11), open its metadata in the remote source and
   record present or missing. A field on TST is not proof it exists on QAS. Probe a table only with a
   filter on client plus company or key (and year where it has one) and `TOP 200`. Do not run
   `COUNT(*)` on large tables such as `BSEG`.
7. **Business data stays closed until step 0.10 is recorded** (who sees real data, screenshots,
   retention). `T001` and `T024` are settings tables; the B1 list is metadata only until then.

| Done when | Stop if |
|---|---|
| Count and rows return, the filter reaches SAP, B1 tables are listed, nothing was copied | Authorisation error, missing table, a filter that stays in HANA, a slow or unbounded read, or Basis sees load on SAP |

8. Drop the virtual tables, including the earlier `T024` one in the `DBADMIN` schema, and `JOD_PILOT`
   when finished. Keep or drop the remote source, and write down which.

## Step 5: TST, optional and separate

QAS is the pilot source (decision 18). Do TST only if a check needs it, for example a field that is
not on QAS.

1. Create a new remote source for TST, with the TST read-only user and new virtual tables. Reuse
   nothing from QAS.
2. Switch **Streaming Read** off on it before browsing. The QAS build showed that with it on, browsing
   returns a blank row and no error (guide section 10.3).
3. Repeat step 4 points 2 to 6.

**Done when** the same checks pass on TST and the clean-up is done. **Stop if** as in step 4.

## Record the result

| Step | Date | Pass or fail | Note (no business data) |
|---|---|---|---|
| 0 Written answers | | | |
| 1 Host | 2026-12-14 | Deviation D2 | Agent on a laptop; move to a managed server |
| 2 Allowed connection | 2026-12-14 | Deviation D1 | All IP addresses; replace with the company's outgoing address |
| 3 Agent and adapter | 2026-12-14 | Pass | Agent connected, `ABAPAdapter` registered (guide sections 8, 9) |
| 4 QAS bounded checks | 2026-12-14 | Started | `T024` rows returned for client 300; `T001` count, push-down and B1 metadata still to do |
| 5 TST (optional) | | | |

Table and field results go into `docs/field-evidence.md` through a pull request.

## Not settled yet

| Unknown | Settled by |
|---|---|
| How the app reads a remote source from its HDI container, one container per source | Build plan 2.1 |
| Final names of remote sources and schemas | Build plan 2.1 |
| Loader that moves data into the app. None exists today | Build plan 3.2 |

## Sources

- Owner's build record, redacted: [`docs/critical/ECC_QAS_to_HANA_Cloud_Connection_Guide.md`](../critical/ECC_QAS_to_HANA_Cloud_Connection_Guide.md)
  (critical project document; index in [`docs/critical/README.md`](../critical/README.md))
- SAP tutorial: [Connect SAP ECC to SAP HANA Cloud](https://developers.sap.com/tutorials/hana-cloud-connection-guide-5.html)
  (install, connect, register, remote source)
- SAP: [Configuration Guide for SAP HANA Cloud, SDI](https://help.sap.com/doc/a563947845924d028c14b58db6e63399/2.0_SPS08/en-US/e100d077cabd45e79c5759dd118e873d.pdf)
  and [DP Agent Installation and Update Guide](https://help.sap.com/doc/4c1590f2df58404c8e52466357daa652/2.0_SPS08/en-US/0f37bda00cc441529ae2c5a86418af90.pdf)
  (read these with Basis; not checked line by line here)
