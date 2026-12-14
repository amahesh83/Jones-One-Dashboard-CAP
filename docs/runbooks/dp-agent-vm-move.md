# DP Agent: moving from the work laptop to a VM, the short path

Paper only, written 14 Dec 2026. It **does not repeat** `dp-agent-gap-closure.md` (PR #114); it picks the steps that
free the laptop and says what to leave for later. Section numbers below are that file's. Nothing here was run.
**Unverified** marks anything recalled. No host, address, user or password is in this file; use the placeholders from
the build guide. Everything here is owner-only (SAP access, shared database, credentials).

## 1. Short answer

The agent can be moved **now**; it does not need the loader. But it needs a server that is on all the time, a network
rule and a web-filter bypass, and those are other teams' lead times, so I cannot estimate them. **Do not stop the laptop
agent until the new one is connected and proves `T001` = 25.** If the laptop has to go first, nothing in HANA is lost
(the pilot data is real tables in `JOD_PILOT`); only new pulls from QAS stop.

## 2. Decisions needed first

| Decision | Why | Who |
|---|---|---|
| Which VM, and who owns it (patching, backup, restart) | The agent keeps its own address; a moved address breaks it (Guide §8.1). "Nobody owns it" fails the move (gap closure §5.1) | Owner, Basis |
| Can that VM reach QAS and HANA Cloud directly | It needs outbound port 443 to HANA Cloud and the RFC ports to QAS. The personal laptop reaches QAS through a remote VM, which may not be the same machine (**Unverified**) | Owner, Basis |
| Final names (agent, remote source, owner user) | A later rename means a new remote source (gap closure §5, build plan 2.1) | Owner |

## 3. Fast path, in order

| # | Do | Gap-closure step | Done when |
|---|---|---|---|
| 1 | Written answers for the server rows (OS, service account, memory, owner) | §5.1 | Every row has an answer |
| 2 | Network rules from the VM to HANA Cloud (443) and QAS (RFC ports); `Test-NetConnection` from the VM | §5.2 step 1 | Both `TcpTestSucceeded : True` |
| 3 | Web filter bypass for `*.hanacloud.ondemand.com` | §4 (D6) | Certificate issuer seen from the VM is not the company filter (§5.2 step 3) |
| 4 | Add the VM's outgoing address to the allowlist, **adding only**. The setting is "all addresses" today so nothing changes | §5.2 step 2 | Noted privately |
| 5 | New agent admin user, install the agent, connect, register agent and `ABAPAdapter`, with new names | §5.2 steps 4 to 8 | `SYS.M_AGENTS` shows both agents connected |
| 6 | Revoke `OPERATOR ON USERGROUP DEFAULT` from the new admin once the messaging user exists, restart, check it still connects | §5.2 step 9 | Still connected (**Unverified** for this agent version) |
| 7 | Dedicated remote-source owner user, new remote source on the new agent | §5.2 steps 10, 11 | Saves without error |
| 8 | Prove: `T001` count for client 300 is **25**; one more table count matches `qas-fy2025-source-counts` | §5.2 step 12 | Counts equal |
| 9 | **Gate before retiring the laptop agent** (section 4 below) | | Every box ticked |
| 10 | Unregister the laptop agent (never `CASCADE`), then uninstall it and delete its install folder, which holds saved secrets | §5.2 steps 15, 16 | Laptop clean |

## 4. Gate before step 10

| Check | Why |
|---|---|
| The loader (3.2) or at least one bounded pull of the **chunk pattern** (about 1,000 POs of `EKPO`) ran from the new agent | The pilot's agent ran out of memory on one 307,000-row request. The VM's memory sizing is unproven until a chunked pull runs (`qas-fy2025` §5, §7) |
| The interim copy from `JOD_PILOT` is done, or the owner has decided not to use it (`interim-pilot-to-raw-copy.md`) | The old virtual tables (`V_*`) in `JOD_PILOT` depend on the **old** remote source and agent. The real pilot tables do not |
| Old virtual tables are dropped, **before** `DROP AGENT` | A dependent remote source blocks the drop, and `CASCADE` would take the remote sources with it (gap closure §5.2 step 15) |
| One week of both agents connected (gap closure §5.2 step 14) | Can be shortened by the owner if the laptop is needed sooner; the risk is a missed disconnect |

## 5. What to leave for later (and what it costs)

| Item | Gap-closure | If left |
|---|---|---|
| Narrow the QAS technical user to the 22 tables | §3 (D3) | The read-only rule is met by user, not by role scope. Do it before real use beyond the test |
| Narrow the allowed connections | §6 (D1) | The instance keeps "all addresses". It is the only step that can hurt Vendor Onboarding |
| Rotate passwords | §7 (D4) | New agent users already have fresh passwords. `[ECC_TECH_USER]` and `DBADMIN` stay as they are |

## 6. If it fails

| Symptom | Move |
|---|---|
| New agent will not connect | Do not touch the old agent or the allowlist. Guide §12 and `SYS.M_AGENTS` |
| New agent connects but `T001` fails | Check the remote source's agent is the new one; do not retry a wrong password (SAP locks the user after a few tries) |
| Chunked pull runs out of memory on the VM | The VM's agent memory setting is too small. Setting name and file are **Unverified**; read SAP's DP Agent administration guide. Keep the laptop agent until fixed |
