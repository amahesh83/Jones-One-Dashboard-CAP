# DP Agent gap closure: click-by-click runbook for D1 to D7

For the owner (sole owner of the shared `vob-hana-dev` instance) and Basis. Closes the seven open items in
[`dp-agent-readiness.md`](dp-agent-readiness.md). Every step here touches SAP access, SAP users or the shared
database, so it is **owner-only** (`AGENTS.md`). Agents write this paper and do not run any of it.
No credential, host name or IP address is in this file. Use the placeholders the build guide uses
(`[HANA-CLOUD-HOST]`, `[AGENT_ADMIN_USER]`, `[AGENT_MESSAGING_USER]`, `[ECC_TECH_USER]`, `[QAS-APP-SERVER]`).
Menu names follow the owner's build guide ([`docs/critical/`](../critical/ECC_QAS_to_HANA_Cloud_Connection_Guide.md),
"Guide §") and SAP's pages; your version may word them differently. Read the words on screen, not the numbers.

**How sure each fact is.** `Guide §` = proven on the 14 Dec QAS build. `KBA n` = an SAP Knowledge Base
article whose public preview I read (the full text needs an SAP for Me login, so only the preview is quoted).
`Unverified` = I could not confirm it from a source I could open; the step says how to confirm it safely.
SAP's own help pages on `help.sap.com` could not be opened from the agent environment, so the SDI guides are
listed under "Read with Basis" and none of their text is quoted here.

## 1. Plan at a glance

Do them in this order. D3 and D6 have no effect on Vendor Onboarding and can start today.

| Order | Item | What closes it | Who | Risk to Vendor Onboarding (VO) |
|---|---|---|---|---|
| 0 | Inventory (section 2) | Know who else uses the instance, read-only | Owner | None. Reads only |
| 1a | D3 narrow the QAS user | A trace-based role replaces the broad one (section 3) | Basis | None. Touches ECC QAS only |
| 1b | D6 firewall bypass | IT security bypass for the HANA Cloud domain (section 4) | IT security | None |
| 2 | D2, D5, D7 new agent, new owner user, new names | Agent on a managed server, remote source built clean beside the old one (section 5) | Owner, Basis | None if you only add. Old agent keeps running until the new one is proven |
| 3 | D1 narrow allowed connections | "All IP addresses" becomes the fixed outgoing address (section 6) | Owner | **The only real risk.** Anything outside BTP that connects to the instance can be cut off. Reversible in under a minute |
| 4 | D4 passwords | New users replace old; `[ECC_TECH_USER]` and `DBADMIN` rotated (section 7) | Owner, Basis | `DBADMIN` only, if VO uses it. Checked before rotating |

Why this order: the allowlist (D1) can only be narrowed to an address that is fixed, and that address
exists only once the agent is on a managed server (D2) and the web filter no longer re-routes the traffic (D6).
Passwords go last so they are changed once, on the final setup, not twice.

## 2. Step 0: inventory before you change anything (read-only, about 30 minutes)

Goal: answer "who else connects to `vob-hana-dev`, from where, as which user?" Everything in D1 and D4 depends on it.

1. **Ask the VO owner or read VO's setup:** how does VO connect to the instance? A BTP Cloud Foundry service
   binding, an app on another runtime, or a person's desktop tool (SQL client, `hdbsql`, a BI tool)? Write the
   answer down. **Unknown today:** I found nothing in this repository that says. If VO's app runs on
   Cloud Foundry in BTP it is covered by the "in addition to Cloud Foundry in BTP" option (Guide §4.3). If it
   runs anywhere else (for example Kyma), or a person connects from a desktop, it is not covered and must get
   its own entry before D1.
2. **Sample live connections.** HANA Cloud Central, `vob-hana-dev`, **Open in SAP HANA Database Explorer**, SQL
   console as `DBADMIN`. Run at three different times of day over two working days:

```sql
SELECT USER_NAME, CLIENT_IP, COUNT(*) AS CONNECTIONS
FROM SYS.M_CONNECTIONS
GROUP BY USER_NAME, CLIENT_IP
ORDER BY USER_NAME;
```

```sql
SELECT TOP 50 USER_NAME, USER_DEACTIVATED, LAST_SUCCESSFUL_CONNECT
FROM SYS.USERS
ORDER BY LAST_SUCCESSFUL_CONNECT DESC;
```

3. If a column name is rejected, run `SELECT TOP 5 * FROM SYS.M_CONNECTIONS;` and use the names it shows.
4. Keep the output on your screen or in a private file. **The output contains addresses; do not paste it into
   the repository, a PR or chat.** In the repository, record only counts such as "4 distinct users, 2 address ranges".

| Check | Meaning | Limit |
|---|---|---|
| `M_CONNECTIONS` shows only connections open at that moment | A tool used once a week will not show up in two days of sampling | Treat the list as a minimum. Add one question to every colleague who works with this database |
| `CLIENT_IP` may show a SAP-side proxy address, not the real caller | Do not copy it blindly into the allowlist. **Unverified** | The allowlist value comes from your network team (section 6), and the proof is behaviour (the agent still connects) |
| The agent's own connection appears here | It tells you which user the agent connects as | Confirm it is `[AGENT_MESSAGING_USER]` |

**Done when** you have written down: VO's connection route, the list of users seen with their purpose, and
whether `DBADMIN` has any connection that is not you. **Stop if** you cannot say what a user is for.
Do not narrow, drop or rotate that user.

## 3. D3: narrow `[ECC_TECH_USER]` to the 22 tables (Basis, ECC QAS, no VO risk)

**What is wrong.** The QAS technical user is broadly authorised (Guide §14). The agent only has to read
the tables below. Today's rights are far wider, which breaks the read-only rule in `docs/sap-access.md`.

**The 22 tables actually read** (client 300, from `docs/qas-fy2025-source-counts-2026-12-14.md` section 5):

| Group | Tables |
|---|---|
| Reference | `T001`, `TBSL`, `TCURX`, `TCURF` |
| Vendor | `LFA1` |
| Invoice verification | `RBKP`, `RSEG`, `RBCO` |
| Accounting | `BKPF`, `BSEG`, `BSIK`, `BSAK`, `FAGLFLEXA` |
| Purchasing | `EKKO`, `EKPO`, `EKKN`, `EKET`, `EKBE`, `EBAN` |
| Payment-chain tables | `/SAPPCE/TDPC01`, `/SAPPCE/TDPC20`, `/SAPPCE/TDPC21` |

`T024` is not on the list: it was only the first connection test. Tables named in build plan 0.17/0.18
(for example `CDHDR`, `CDPOS`, `LFB1`) are **not** read yet. Add a table to the role only when the loader
reads it. This list is one source with `db/raw.cds`; if that changes, this list changes in the same PR.

**What SAP checks (starting point, to be confirmed by the trace).**

| Authorisation object | Starting value | How sure |
|---|---|---|
| `S_RFC` | `RFC_TYPE` = `FUGR`, `ACTVT` = `16`, `RFC_NAME` = the function groups the trace names | The readiness runbook names it as SAP's starting point. **Function-group names unverified**: do not guess them, take them from the trace |
| `S_TABU_NAM` | `ACTVT` = `03`, `TABLE` = the 22 names above (the `/SAPPCE/` names in full) | Named in the readiness runbook. **Unverified** that the adapter checks this object. It is the narrowest option, so try it first |
| `S_TABU_DIS` | `ACTVT` = `03`, `DICBERCLS` = the authorisation groups of the 22 tables | KBA 3755809: the adapter checks `S_TABU_DIS` (group `SC`) when a table is imported. It is wider: it opens every table in the group. Use only if the trace shows it is checked |
| `S_DEVELOP` | `ACTVT` = `03`, `OBJTYPE` = `TABL`, `OBJNAME` = `T002`, `DEVCLASS` = `FB` | KBA 3755809: checked when a table is imported. The KBA says the check "appears to run once". Do not rely on that: the trace decides |
| `S_SDSS` | Values not known | KBA 3663908: SU53 showed `S_SDSS` missing, and granting it alone did not fix that case. The public preview gives no resolution. Basis reads the full KBA |
| `S_BTCH_JOB` | Probably not needed | Named in the readiness runbook as a starting point. Decisions say tables only, no batch jobs. Leave it out and let the trace prove it |

SAP KBA 3763132 ("What's the authorizations required for ABAPAdapter remote source connection user") is the
article that should hold the authoritative list. Only its title and applicability were readable. **Basis, please open it with your
SAP for Me login and compare it with the table above before role design.**

### Steps (Basis does; owner watches)

1. **Look up the groups.** In QAS client 300, SE16N, table `TDDAT`, filter `TABNAME` to the 22 names, maximum 200 hits.
   Write down each table's authorisation group (`CCLASS`). This is only metadata and may go into the PR.
2. **Start the trace.** ST01, authorisation check trace on, user filter `[ECC_TECH_USER]`, nothing else.
   ST01 is system-wide, so keep it short and tell other QAS users first. Do not leave it on overnight.
3. **Owner runs the work, in this order, in Database Explorer through the remote source:**
   1. Browse the ABAP tables folder and open the remote source (Guide §11.1).
   2. Create one virtual table for each of the 22 tables (Guide §11.2). Check the name HANA proposes: it uses the description, not the table name.
   3. For each virtual table run `SELECT COUNT(*) ... WHERE MANDT = '300'` and `SELECT TOP 200 ...`. Do not count `BSEG`, `BKPF`, `FAGLFLEXA`, `EKBE` this way: use `TOP 200` only (`docs/sap-access.md`).
   4. Run **one chunk of the pilot load pattern** (`docs/qas-fy2025-source-counts-2026-12-14.md` section 7), for example one block of about 1,000 POs for `EKPO`. This catches checks that a plain `SELECT` does not.
4. **Stop the trace** and read it. Basis lists every authorisation object checked, its field values, and pass or fail.
5. **Build the role** with only the objects and values the trace shows, using the narrowest form (`S_TABU_NAM` by table name). Name the role as Basis's naming rule requires. Record the role name, objects and values in the PR. No user ID.
6. **Swap, do not add.** Assign the new role. Then remove the old broad roles or profile from the user (SU01).
7. **Re-test with the trace on again**: repeat step 3. Every table must pass.
8. **Negative test.** Try one table that is **not** on the list, in a different authorisation group. Expect a refusal. This proves the role is narrow.
9. **Repeat steps 6 and 7 after the agent moves** (section 5), because the loader's chunk pattern must also pass from the new agent.

| Done when | Stop if |
|---|---|
| All 22 tables return rows, the negative test is refused, the old broad profile is gone, objects and values are recorded | The trace shows an object you do not understand. Stop, record the name and fix it with SAP's KBA, not with a wider role. Never "fix" it with `SAP_ALL` |

**Risk to VO:** none. **Rollback:** Basis re-assigns the previous role (keep its name until D3 passes). Rollback is a failure of the least-privilege goal, so note why it was needed.

## 4. D6: firewall bypass for the HANA Cloud domain (IT security, no VO risk)

Why it matters for D1: the build used a web filter (Guide §7.4: the filter's root certificate had to be imported into
the agent). **Inference, not verified here:** if the filter proxies the agent's traffic, HANA Cloud sees the filter's
address, not a fixed company address, so the allowlist (D1) cannot be narrowed to one fixed address until this is
bypassed. Ask IT security which it is. Do D6 before D1.

Send this to IT security:

> Please add `*.hanacloud.ondemand.com` to the TLS inspection bypass list for the SAP Data Provisioning Agent server
> `<server name>`, and confirm in writing: (1) the fixed public address that this server's outbound traffic to that
> domain leaves from, (2) that this address will not change without notice to the owner, (3) the date it is live.
> Reason: the agent holds a long-lived secure connection to our SAP HANA Cloud database; inspected traffic broke it
> (certificate errors), and SAP's address allowlist needs one stable address. Direction is outbound only, port 443.

| Done when | Stop if |
|---|---|
| IT security replies with the fixed address and date. From the agent server the check in section 5 step 3 shows the **real** certificate chain, not the company's | They cannot give a fixed address. Then D1 can only be narrowed to the range they give: record the range, and the reason, in `docs/decisions.md` for a decision |

Keep the address in a private file. It does not go into the repository.

## 5. D2 + D5 + D7: move the agent, build the owner user and use final names

**Design.** Build the new agent beside the old one, with a new agent name and new database users, so nothing
that works today is altered. Switch only when the new one is proven. This closes D5 (dedicated user) and D7
(names) at the same time, and replaces the old agent users (so D4 needs no rotation for them).

**Decide first** (owner): server, names. Names come from build plan 2.1; if it is not decided, use the proposals
below and record them, because a later rename means a new remote source.

| Choice | Proposal (not decided) | Needs |
|---|---|---|
| Agent name | A new full name, not `dpagent_jeg_ecc_qas`; type it in full (the tool offers a short default, Guide §8.1) | Owner |
| Remote source | `JOD_QAS_ECC` (the name used in the readiness runbook) | Build plan 2.1 |
| Owner user of the remote source | A dedicated user, for example `JOD_REMOTE_OWNER`, not `DBADMIN` | Owner |
| Pilot schema | `JOD_PILOT` stays throwaway until the loader is live (owner rule, 14 Dec) | Owner |

### 5.1 Server requirements (Basis and IT agree in writing before installing)

| Requirement | Why | Source |
|---|---|---|
| A managed server that stays on, with a fixed internal address | The agent stores its own address at registration and stops if it changes (Guide §8.1) | Guide §8.1, §14 |
| Operating system listed for HANA SDI 2.0 | Support | SAP Product Availability Matrix (readiness runbook step 1) |
| Outbound only: server to HANA Cloud on port 443, server to `[QAS-APP-SERVER]` on the instance's RFC ports (3201 and 3301 confirmed for instance 01) | Both were tested from the laptop | Guide §13 |
| **No inbound hole from ECC** while Streaming Read stays off | Streaming is the only reason ECC would connect back (Guide §10.3). Basis to confirm no other reason | Guide §10.3 |
| A service account for the Windows service, not a local administrator | The laptop ran as local administrator because the domain account failed with return code 1068 (Guide §6.5). Apply the same fix on the server, do not copy the workaround | Guide §6.5, KBA 2462715 (changing the service account) |
| Enough memory. The pilot agent ran out of memory on a 307,000-row pull | Small requests (about 1,000 POs per slice) are the rule, but ask Basis for the memory sizing in SAP's installation guide | `docs/qas-fy2025-source-counts-2026-12-14.md` §5, §7. Heap setting name and file: **Unverified**, read it in the DP Agent Administration Guide |
| Backups, patching and monitoring owned by someone named | "Moved to a server" fails if nobody owns it | You and Basis |
| Monitoring check | A scheduled `SELECT ... FROM SYS.M_AGENTS` (connected or not, time of last connect) raised to a person | Guide §9.1 shows the view |

**Done when** Basis has a written answer for every row. **Stop if** the answer to "who owns it" is "nobody".

### 5.2 Click path

1. **Request the network rules** (Basis, network team): from the new server to `[HANA-CLOUD-HOST]` port 443, and to
   `[QAS-APP-SERVER]` on the RFC ports. Check from the server in PowerShell (use your real values):

```powershell
Test-NetConnection [HANA-CLOUD-HOST] -Port 443
Test-NetConnection [QAS-APP-SERVER] -Port <rfc-port-from-Basis>
```

   Both must say `TcpTestSucceeded : True`.
2. **Add the new server's outgoing address to the allowlist, adding only.** BTP cockpit, subaccount, SAP HANA Cloud Central,
   `vob-hana-dev`, **Manage Configuration**, **Connections**, **Allowed connections**. Today it is set to all IP addresses
   (Guide §13), so this step changes nothing yet. Write the new entry into your private notes for section 6.
3. **Confirm the web filter is bypassed.** From the server run the certificate check in Guide §7.4 step 1 (PowerShell,
   `SslStream`, last line `RemoteCertificate.Issuer`). The issuer must be SAP or a public authority, not the company's
   web security product. If it names the company's product, D6 is not done: import the certificate as in Guide §7.4 for now.
4. **Create the new agent admin user** (SQL console as `DBADMIN`), with a long unique password that you type
   yourself and store only in your password manager:

```sql
CREATE USER [NEW_AGENT_ADMIN] PASSWORD "<typed-by-you>" NO FORCE_FIRST_PASSWORD_CHANGE;
GRANT AGENT ADMIN, ADAPTER ADMIN TO [NEW_AGENT_ADMIN];
GRANT OPERATOR ON USERGROUP DEFAULT TO [NEW_AGENT_ADMIN];
```

   Do not paste the real password in a screenshot, ticket or chat. Console history can keep statements: clear it afterwards
   (Database Explorer, SQL console history).
5. **Install the agent** (Guide Part C, §6.1 to §6.5) with the new agent name and the service account from 5.1.
6. **Connect it** (Guide §7.5): `[NEW_AGENT_ADMIN]`, create a **new** messaging user (answer `true`, the tool sets its rights), encrypted `true`.
7. **Register the agent and `ABAPAdapter`** (Guide §8). Type the agent name in full, and the server's own address.
8. **Prove it from the database** (Guide §9): `SELECT * FROM SYS.M_AGENTS;` shows both agents connected, and `SYS.ADAPTERS` lists `ABAPAdapter` for the new one.
9. **Tighten the agent admin user now.** `OPERATOR` on user group `DEFAULT` lets this user create, change and drop **any**
   user in that group, and the guide says new users land in `DEFAULT` (Guide §4.4). If VO's database users are in `DEFAULT`
   (check: `SELECT USER_NAME, USERGROUP_NAME FROM SYS.USERS;`), this grant reaches them. Once the messaging user exists:

```sql
REVOKE OPERATOR ON USERGROUP DEFAULT FROM [NEW_AGENT_ADMIN];
```

   Then restart the agent service and check `SYS.M_AGENTS` again. It should still show connected: KBA 3205125 says the
   admin credentials are removed from the tool when the agent restarts, which suggests the admin user is used only to
   configure. **Unverified for this version.** If the agent does not reconnect, grant it back and note the finding.
10. **Create the remote-source owner user (D5)**, a dedicated user with `CREATE REMOTE SOURCE` only (the readiness runbook
    step 3 list; add exactly the privileges a failing statement names, nothing wider), and an empty schema for its objects.
11. **Create the new remote source (D7 name)** as that user, in Database Explorer: right-click **Remote Sources**, **Add Remote Source**.
    Same form as Guide §10.2 with: **Adapter** `ABAPAdapter`, **Source Location** the **new** agent, **Connection Type**
    Custom Application Server, **Streaming Read Off**, **Credentials Mode** Technical User, user `[ECC_TECH_USER]`.
    Type the password in that form yourself. If it saves, the whole chain works (Guide §10.3). **Do not retry a wrong password:**
    SAP locks the user after a few attempts (readiness runbook step 4).
12. **Prove the new path with the same checks as before**: `T001` count for client 300 equals **25** and the `TOP 200` query
    returns rows (readiness runbook step 4). Compare one more table's count with `docs/qas-fy2025-source-counts-2026-12-14.md`.
13. **Run the D3 trace test again** from the new agent (section 3, step 9).
14. **Let both run in parallel for one working week.** Watch `SYS.M_AGENTS` daily. The loader, when it exists (build plan 3.2),
    points only at the new remote source.
15. **Retire the laptop agent:** in the config tool use **Agent Registration** and unregister (read the menu on screen). The SQL
    form is `DROP AGENT "<old agent name>";` (**syntax unverified**, check the SAP HANA SQL reference first). **Never add
    `CASCADE`**: it also drops the remote sources and virtual tables that depend on the agent. If a dependency blocks it,
    drop the old remote source and its virtual tables first (the pilot is throwaway; `JOD_PILOT` stays until the loader is live).
16. **Uninstall the agent from the laptop** and delete its install folder. It holds saved connection settings and secrets
    (Guide §13: install folder, the imported certificate store).
17. **Drop the old test objects (D5):** the `T024` virtual table in the `DBADMIN` schema, and the old remote source `ECC_QAS` once nothing uses it.

| Done when | Stop if |
|---|---|
| New agent connected beside the old one; `T001` = 25; D3 trace passes from it; one week without a disconnect; old agent unregistered; old objects dropped | The new agent will not connect: do not change the allowlist, do not touch the old agent. Use Guide §12 and `SYS.M_AGENTS`. The old agent keeps working in the meantime |

**Risk to VO:** none, because everything is added. Steps 4 and 9 never touch an existing user, and step 2 is additive.
**Rollback:** nothing to roll back until step 15; before it, drop only the new objects.

## 6. D1: narrow the allowed connections (the one step that can affect VO)

**Pre-conditions, all of them:** section 2 inventory is done and every user and address in it is explained. D6 and D2 are done.
IT security gave you the fixed outgoing address in writing. The new agent has run for a week. You and the VO owner
have agreed a 30-minute window when a break is acceptable.

1. **Write down the current setting** (private notes: option chosen and every entry).
2. HANA Cloud Central, `vob-hana-dev`, **Manage Configuration**, **Connections**, **Allowed connections**.
3. Select the third option, **Allow specific IP addresses and IP ranges (in addition to Cloud Foundry in BTP)** (Guide §4.3).
   BTP's own wording can differ slightly (KBA 3244236 writes "in addition to BTP").
4. Enter every address from the inventory that must stay: the fixed outgoing address for the agent, plus any desktop or
   non-BTP source found in section 2. **Whether ranges are accepted as CIDR on this screen is unverified**: if you must give a range,
   use the format the screen shows.
5. **Review and Save.** Guide §4.3: the change takes effect immediately, and no restart is needed.
6. **Check within five minutes:**

| Check | Pass |
|---|---|
| `SELECT * FROM SYS.M_AGENTS;` | New agent still `CONNECTED`, recent connect time |
| Run the `T001` count through the new remote source | 25 |
| VO: ask its owner to open the app and do one read | Works |
| Database Explorer and HANA Cloud Central still open | Works (they run inside BTP) |
| Anyone on the inventory list who connects from a desktop | Still connects |

7. **If any check fails: roll back at once.** Same screen, select **Allow all IP addresses**, Review and Save. Record which
   check failed. The cause is almost always an address that was missing from step 4.
8. **Watch for a week.** Ask the team to tell you about any connection error. A tool used only monthly (month-end
   reporting) will only show up then. Put a reminder on month-end.

**Optional second lock, later (not required to close D1).** HANA Cloud supports connect restrictions per user group, with IP
conditions in CIDR form, checked after sign-in. SAP's own blog describes it, including the functions
`PUBLIC.VALIDATE_USERGROUP_CONNECT_RESTRICTION` to test a restriction before you rely on it. **Never put a restriction on
`DEFAULT`**: VO's users are likely in it. Create a separate group for the agent users and test on a spare user first. How
that interacts with the config tool creating the messaging user in `DEFAULT` is **unverified**. Leave this out unless you
want it.

| Done when | Stop if |
|---|---|
| Allowed connections are specific, all five checks pass, a week with no complaint | Any check fails and the cause is not clear in 15 minutes: roll back and ask. Do not leave the instance on "all" over a weekend because a step is unfinished: nothing has been lost, nothing needs to be rushed |

## 7. D4: password rotation without breaking the remote source

**Which secrets exist and where each is stored.**

| Secret | Stored in | Used by | Break if changed wrongly |
|---|---|---|---|
| `[AGENT_ADMIN_USER]` (old) | Typed when configuring. KBA 3205125: not kept in the config tool after an agent restart | Registering the agent | Low. Not needed at run time (inference; see 5.2 step 9) |
| `[AGENT_MESSAGING_USER]` (old) | The agent's own secure storage | The agent, all the time | **High.** The agent keeps trying the old password, and HANA locks the user (KBA 3194637). Changed without the "no forced change" flag, the agent fails with JDBC error 414, "must change password" (KBA 3300265) |
| `[ECC_TECH_USER]` | HANA's remote source credentials, typed in by you | Every remote read | A wrong password locks the SAP user after a few attempts |
| `DBADMIN` | You, in your password manager | HANA Cloud Central, any app or tool that uses it | Unknown: VO may use it. Checked first |

**Order, and why.**

| # | Do | Why this position |
|---|---|---|
| 1 | The two old agent users are **not rotated**: the new agent (section 5) already uses new users with new passwords. After the old agent is unregistered and a week has passed, deactivate then drop them (below) | Rotating the messaging user in place is the riskiest rotation (lockout, error 414). Replacing it avoids it |
| 2 | Rotate `[ECC_TECH_USER]` (7.1), after D3 is done | It is isolated. A wrong step is repaired by Basis unlocking the user. Doing it after D3 means two changes never overlap |
| 3 | Rotate `DBADMIN` (7.2), last | Highest chance of hurting the shared instance, so it is done when everything else is stable and the inventory is complete |
| 4 | Rotate everything again at the end of third-party work | The guide says passwords were shared during setup (Guide §14) |

### 7.1 `[ECC_TECH_USER]`, in this order

1. **Make sure nothing is reading.** No load, no open query on the remote source. (Today there is no scheduled run; the
   nightly run is not built, `nightly-run-gaps.md`.)
2. **Basis sets the new password** in SU01 for the System user, with no expiry. Basis tells you it is done, **not the password**.
   You and Basis agree how the password is handed over without chat or e-mail (Basis types it into the form with you, or you set it yourself).
3. **You update the remote source straight away**, in Database Explorer: open the remote source, **Edit**, Credentials Mode
   Technical User, type the new password, save. SAP's own SQL form is
   `ALTER REMOTE SOURCE ... WITH CREDENTIAL TYPE 'PASSWORD' USING 'user=...;password=...'` (the pattern is shown in an SAP blog on
   federation), but typing a password into SQL leaves it in console history. Use the form.
4. **Test once:** the `T001` count. If it fails with an authorisation message, **stop**. Do not retry. Ask Basis to check in SU01 whether the user is locked.
5. If it works, the old password is dead. Record the date in your private notes and the change in the PR as "rotated, no value".

**Rollback:** Basis resets the password to a value you both know and you repeat step 3. Do this before the next read.

### 7.2 `DBADMIN`

1. **Stop here if section 2 showed VO or any app connecting as `DBADMIN`.** Ask VO's owner to move it to its own user first. VO owner's decision, not this runbook's.
2. Change the password in HANA Cloud Central (the instance's **Actions** menu: the option is named differently in different releases; I could not confirm the current wording). If you
   cannot find it, use `ALTER USER DBADMIN PASSWORD "<typed-by-you>";` in the SQL console you are already signed in to, then clear the console history.
3. Test: sign out, sign in with the new password, open the SQL console. Do not sign in with the old password again.
4. Day to day, use a named admin user instead of `DBADMIN` and keep `DBADMIN` for emergencies. Not required to close D4.

### 7.3 Old agent users, after retirement

```sql
ALTER USER [OLD_AGENT_ADMIN] DEACTIVATE USER NOW;
ALTER USER [OLD_AGENT_MESSAGING] DEACTIVATE USER NOW;
```

Wait a week. If nothing breaks, drop them. Do not drop a user that `SYS.M_CONNECTIONS` still shows.

| Done when | Stop if |
|---|---|
| `[ECC_TECH_USER]` and `DBADMIN` rotated, old agent users deactivated then dropped, the new agent still connected, `T001` still 25 | A lockout appears: stop, do not retry, unlock the user, find which program keeps the old password. The old messaging user is the usual cause (KBA 3194637) |

## 8. D5, D6 and D7 summary

| Item | Closed in | Evidence it is closed |
|---|---|---|
| D5 dedicated user and schema | 5.2 steps 10, 11, 17 | Remote source owned by the dedicated user, nothing left in the `DBADMIN` schema |
| D6 web-filter bypass | Section 4 | IT security's written reply, real certificate chain seen from the new server |
| D7 names | 5.2 and build plan 2.1 | Final names recorded in `docs/decisions.md` |

## 9. What is not known yet

| Unknown | Settled by |
|---|---|
| How VO connects to the instance, and whether it uses `DBADMIN` | Section 2 |
| Whether HANA sees the agent's real outgoing address or a proxy address | IT security's written address, then the behaviour test in section 6 |
| Exact function-group names for `S_RFC`, and whether `S_TABU_NAM` is enough | The ST01 trace (section 3) and KBA 3763132 read in full by Basis |
| Values for `S_SDSS` | KBA 3663908 in full |
| Whether `S_DEVELOP` is needed after the first import | The trace |
| Exact commands for changing the messaging user's stored password in the agent | DP Agent Administration Guide (SAP says the config tool and the Secure Storage utility can run in batch mode; I did not read the commands). In this runbook the messaging user is replaced, not changed, so it is not needed |
| Heap size setting and file for the agent | DP Agent Administration Guide |
| Whether `DROP AGENT` syntax and the config tool's unregister menu are as described | Check on screen; SAP HANA SQL reference |
| CIDR support in the Allowed connections box | The screen in HANA Cloud Central |
| SAP Note 2419138 (the agent's minimum version, readiness runbook) | The Note itself. The number is copied from the readiness runbook and I did not verify it |

## 10. Record of the result

One line per item. No addresses, user IDs or passwords.

| Item | Date | Pass or fail | Note |
|---|---|---|---|
| Step 0 inventory | | | Number of distinct users and address ranges |
| D3 role | | | Role name, objects, number of tables, negative test result |
| D6 bypass | | | IT ticket reference |
| D2/D5/D7 new agent | | | Agent name, remote source name |
| D1 narrowing | | | Checks 1 to 5, window used, rollback needed (yes or no) |
| D4 rotation | | | Which secrets rotated and on what date. No values |

Update the table in `dp-agent-readiness.md` through a PR when an item closes. Table and field results go to
`docs/field-evidence.md`.

## Read with Basis (not read line by line here)

- SAP: [Configuration Guide for SAP HANA Cloud, SDI](https://help.sap.com/doc/a563947845924d028c14b58db6e63399/2.0_SPS08/en-US/e100d077cabd45e79c5759dd118e873d.pdf)
  and [DP Agent Installation and Update Guide](https://help.sap.com/doc/4c1590f2df58404c8e52466357daa652/2.0_SPS08/en-US/0f37bda00cc441529ae2c5a86418af90.pdf)
  (the ABAP adapter authorisations, agent memory, the Secure Storage utility).
- SAP Knowledge Base articles (SAP for Me login for the full text): 3763132 (authorisations for the ABAPAdapter user),
  3755809 (`S_TABU_DIS`, `S_DEVELOP` at import), 3663908 (`S_SDSS`), 3194637 and 3300265 (messaging user password),
  3205125 (agent restart and the config tool), 2462715 (Windows service account), 3573328 (credential automation),
  3396818 and 3244236 (HANA Cloud allowlist).
- SAP Community blog, [Connection restrictions and their relation to user groups in SAP HANA Cloud](https://blogs.sap.com/t5/technology-blogs-by-sap/connection-restrictions-and-their-relation-to-user-groups-in-sap-hana-cloud/ba-p/13665855).
- SAP tutorial, [Connect SAP ECC to SAP HANA Cloud](https://developers.sap.com/tutorials/hana-cloud-connection-guide-5.html) (allow the agent host's address in the instance).
- Owner's build record: [`docs/critical/ECC_QAS_to_HANA_Cloud_Connection_Guide.md`](../critical/ECC_QAS_to_HANA_Cloud_Connection_Guide.md).
