# Critical project documents

Documents here are the only record of how something critical was built. If one is lost, the work
cannot be repeated from memory. Do not delete or move them. Change them only by pull request, and
say in the pull request what changed and why.

| Document | What it is | Recorded | Status |
|---|---|---|---|
| [ECC QAS to HANA Cloud connection guide](ECC_QAS_to_HANA_Cloud_Connection_Guide.md) (also as [`.docx`](ECC_QAS_to_HANA_Cloud_Connection_Guide_Final.docx)) | Step-by-step build of the Data Provisioning Agent, the ABAP adapter and the remote source that connect SAP ECC **QAS** client 300 to the shared HANA Cloud database. Includes the four traps that stopped the build and the list of what is still outstanding | 2026-12-14 | Built and proven by the owner on QAS. Version 2.0 |

## Why it is critical

| Reason | Detail |
|---|---|
| It is the SAP pipe | Every real-data step in `docs/build-plan.md` (3.1 evidence, 3.2 loader, 3.4 first load) goes through this connection |
| The failures are misleading | Three of the four traps gave an error that named the wrong cause. The guide says what each one really was |
| It records what was built | Section 13 of the guide is the change record: what exists, and what was deliberately left (section 14) |

## What was removed before it went into GitHub

Repository rule: no credentials, addresses or user IDs in GitHub (`docs/sap-access.md`, `AGENTS.md`).
The owner's original has the real values and stays with the owner. This copy has placeholders, in
both the `.docx` and the Markdown, in the same places.

| Placeholder in the guide | What it replaces |
|---|---|
| `[HANA-CLOUD-HOST]` | SQL endpoint host name of the HANA Cloud instance (it contains the instance ID) |
| `[HANA-INSTANCE-ID]` | The HANA Cloud instance ID |
| `[SUBACCOUNT-SUBDOMAIN]` | The BTP subaccount subdomain |
| `[QAS-APP-SERVER]`, `[DEV-APP-SERVER]`, `[PRD-APP-SERVER]`, `[TST-APP-SERVER]` | Internal IP addresses of the SAP application servers |
| `[OTHER-NETWORK-RANGE]` | The internal network range of the other SAP systems |
| `[AGENT-HOST-IP]` | Internal IP address of the machine the agent runs on |
| `[AGENT_ADMIN_USER]`, `[AGENT_MESSAGING_USER]` | The two HANA database users the agent uses |
| `[ECC_TECH_USER]` | The technical user in ECC QAS |
| `[local-admin-account]` | The Windows account the agent service runs under |
| "purchasing group codes" | The two purchasing group codes seen when testing table `T024` |

What was checked and left in on purpose:

| Left in | Why it is safe |
|---|---|
| `changeit` | The public default password of every Java certificate file. It protects no secret; the file holds only public certificates |
| `YourPassword1` | A placeholder in an example statement, not a real password |
| `DBADMIN`, system IDs (DEV, QAS, PRD, TST), client `300`, ports, folder paths | Standard names and settings, not secrets |
| The agent name, the remote source name `ECC_QAS` | Names of objects, not credentials |

The scan covered every part of the `.docx` (body, footer, properties) and the Markdown, for passwords,
keys, tokens, IP addresses, host names and user IDs. No real password or key was in the original.

Ask the owner for the unredacted original when real values are needed. Never paste them into an
issue, a pull request, a log or a chat that is stored in this repository.
