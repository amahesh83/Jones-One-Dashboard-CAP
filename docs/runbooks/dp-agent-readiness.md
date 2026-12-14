# DP Agent readiness: host check, TST pilot, QAS repeat

For the owner to run alone. Every SAP connection is owner-only (`AGENTS.md`). Agents do not run any of it.
Status: **not started**. The first BTP step is done; the test database is the shared `vob-hana-dev`
instance (decision 21). Screen and menu names follow SAP's guides and may differ on your version.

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

## Step 4: TST pilot, the smallest read-only proof

1. Database Explorer, `vob-hana-dev`, **Catalog**, right-click **Remote Sources**, **Add Remote Source**.
2. Name `JOD_TST_ECC` (proposed). Adapter `ABAPAdapter`. Source location: your agent.
3. Application server, client `300`, instance number from Basis. Enter the TST read-only user yourself.
   **Do not retry a wrong password**: SAP locks users after a few attempts.
4. Create an empty schema `JOD_PILOT` (proposed) for this test only.
5. Open the remote source, find table `T001`, **Create Virtual Table** in `JOD_PILOT` as `V_T001`.
   Do not add a replica or a subscription.
6. Run:

```sql
SELECT COUNT(*) FROM JOD_PILOT.V_T001 WHERE MANDT = '300';
SELECT TOP 200 BUKRS, WAERS FROM JOD_PILOT.V_T001 WHERE MANDT = '300' ORDER BY BUKRS;
```

7. Run **Explain Plan** on the second query. The client filter must be in the statement sent to SAP.
8. For each table in permission batch B1 (build plan 0.11), open its metadata in the remote source and
   record present or missing. Probe a table only with a filter on client plus company or key (and year
   where it has one) and `TOP 200`. Do not run `COUNT(*)` on large tables such as `BSEG`.

| Done when | Stop if |
|---|---|
| Count and rows return, the filter reaches SAP, B1 tables are listed, nothing was copied | Authorisation error, missing table, a filter that stays in HANA, a slow or unbounded read, or Basis sees load on SAP |

9. Drop the virtual tables and `JOD_PILOT`. Keep or drop the remote source, and write down which.

## Step 5: QAS repeat, separately

Do not start until the TST pilot passed **and** the real-data handling rules are recorded (step 0.10).

1. Repeat step 4 with a new remote source `JOD_QAS_ECC`, the QAS read-only user and new virtual tables.
   Reuse nothing from TST.
2. Check the `T001` count against the 25 company codes seen on QAS 300 (`docs/sap-access.md`, section
   5). A different number is not an error by itself: record it and find out why before going on.
3. Repeat the B1 metadata list. A field on TST is not proof it exists on QAS.

**Done when** the same checks pass on QAS and the clean-up is done. **Stop if** as in step 4.

## Record the result

| Step | Date | Pass or fail | Note (no business data) |
|---|---|---|---|
| 0 Written answers | | | |
| 1 Host | | | |
| 2 Allowed connection | | | |
| 3 Agent and adapter | | | |
| 4 TST pilot | | | |
| 5 QAS repeat | | | |

Table and field results go into `docs/field-evidence.md` through a pull request.

## Not settled yet

| Unknown | Settled by |
|---|---|
| How the app reads a remote source from its HDI container, one container per source | Build plan 2.1 |
| Final names of remote sources and schemas | Build plan 2.1 |
| Loader that moves data into the app. None exists today | Build plan 3.2 |

## Sources

- SAP tutorial: [Connect SAP ECC to SAP HANA Cloud](https://developers.sap.com/tutorials/hana-cloud-connection-guide-5.html)
  (install, connect, register, remote source)
- SAP: [Configuration Guide for SAP HANA Cloud, SDI](https://help.sap.com/doc/a563947845924d028c14b58db6e63399/2.0_SPS08/en-US/e100d077cabd45e79c5759dd118e873d.pdf)
  and [DP Agent Installation and Update Guide](https://help.sap.com/doc/4c1590f2df58404c8e52466357daa652/2.0_SPS08/en-US/0f37bda00cc441529ae2c5a86418af90.pdf)
  (read these with Basis; not checked line by line here)
