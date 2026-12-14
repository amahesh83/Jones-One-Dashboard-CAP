> **CRITICAL PROJECT DOCUMENT.** This is the build record for the first working connection between
> SAP ECC **QAS** (client 300) and SAP HANA Cloud, through the Data Provisioning Agent and the ABAP
> adapter. Built and verified by the owner on 2026-12-14. Index: [`README.md`](README.md).
>
> **Redacted copy.** Repository rule: no credentials, addresses or user IDs in GitHub. Values in
> `[SQUARE-BRACKETS]` (for example `[QAS-APP-SERVER]`) were removed from the owner's original; the
> legend is in [`README.md`](README.md). The original, with the real values, stays with the owner.
> The `.docx` next to this file is the same document, redacted the same way.

**Connecting SAP ECC QAS to SAP HANA Cloud**

Using the Data Provisioning Agent and the ABAP Adapter

*Step-by-step build and configuration guide*

| **Item**                | **Detail**                                                              |
|-------------------------|-------------------------------------------------------------------------|
| Document purpose        | Build guide — connecting ECC QAS to a new SAP HANA Cloud database       |
| Target database         | vob-hana-dev                                                            |
| Source system           | SAP ECC QAS                                                             |
| Prepared by             | Mahesh Aynor, Jones Engineering Group                                   |
| Version                 | 2.0                                                                     |
| Status                  | Built and verified on ECC QAS, 14 December 2026                         |
| Changes in this version | Four steps added that the first version did not cover. See section 1.3. |

# Contents

The work moves between three different places. This table shows where each part is carried out, so you always know which system you should be logged in to.

| **Section**                                             | **Where the work happens**               |
|---------------------------------------------------------|------------------------------------------|
| 1\. What this document is for                           | Reading only                             |
| 2\. The systems involved                                | Reading only                             |
| 3\. Before you start — what you need to collect         | Email and conversations                  |
| **4. Part A — Prepare the SAP HANA Cloud database**     | **SAP HANA Cloud Central, in a browser** |
| **5. Part B — Prepare SAP ECC QAS**                     | **SAP ECC QAS — Basis do this**          |
| **6. Part C — Install the Data Provisioning Agent**     | **The agent server, in your network**    |
| **7. Part D — Connect the agent to the cloud database** | **Command window on the agent server**   |
| **8. Part E — Register the agent and the adapter**      | **Command window on the agent server**   |
| **9. Part F — Prove it worked**                         | **SQL Console on vob-hana-dev**          |
| **10. Part G — Create the remote source**               | **SAP HANA Database Explorer**           |
| **11. Part H — Run a test, then build the index**       | **SAP HANA Database Explorer**           |
| 12\. If something goes wrong                            | Reference                                |
| 13\. Record of what was configured                      | Completed from the QAS build             |
| 14\. Still outstanding                                  | Reference                                |

*Parts A to H must be done in order. Each one depends on the one before it.*

# 1. What this document is for

This document explains how to connect the SAP ECC QAS system to a new SAP HANA Cloud database, so that data held in ECC can be read from the cloud database.

It is written to be followed from start to finish by someone who has not done this before. Every step says clearly which system you are working in, because the work moves between three different places and that is where mistakes happen.

Nothing in this guide changes any data in ECC. The connection only reads.

## 1.1 What this version adds

Version 1.0 of this guide was written before the build was carried out. Four things came up during the build that it did not cover. Each one stopped the work completely, and none of them produced an error message that pointed at the real cause.

| **What was missing**                                      | **What happened without it**                                                                                    | **Now covered in** |
|-----------------------------------------------------------|-----------------------------------------------------------------------------------------------------------------|--------------------|
| The Windows service will not start under a domain account | Service failed with return code 1068. The listed dependencies were both running, so the message was misleading. | Section 6.5        |
| The company web filter breaks the secure connection       | certificate_unknown and PKIX path building failed. Looked like a database problem. It was not.                  | Section 7.4        |
| One database privilege is missing after creating the user | The tool refused to create the second account it needs.                                                         | Section 4.4        |
| Streaming Read must be switched off                       | Browsing returned a blank row in the browser and no error at all.                                               | Section 10.3       |

> **The pattern worth noticing**
>
> In three of those four cases the error text named something that was not the cause. The service named its dependencies, the browser named nothing at all, and the certificate error named the database.
>
> When a step fails, read the error literally and test the cheapest explanation first. Do not start changing configuration until you know which of several possible causes you are actually in.


## 1.2 What we are building

There are three pieces, and data travels in one direction:

| **Piece**               | **Where it is**              | **What it does**                                                         |
|-------------------------|------------------------------|--------------------------------------------------------------------------|
| SAP ECC QAS             | Your own network             | The SAP system holding the data we want to read                          |
| Data Provisioning Agent | A server in your own network | A small program that reads from ECC locally and passes data to the cloud |
| SAP HANA Cloud          | SAP's cloud, Frankfurt       | The new database that will hold or read the data                         |

The flow is:

> **ECC QAS** → reads locally using the SAP RFC protocol → **Data Provisioning Agent** → sends outbound on port 443 → **SAP HANA Cloud**

> **Important point about security**
>
> The agent always dials out to the cloud. Nothing from the internet dials in to your network.
>
> This means your firewall only needs to allow outbound traffic on port 443, which is the same port a normal web browser uses. No inbound hole from the internet is required.
>
> One qualification. If you later switch on real-time replication, ECC itself opens a connection to the agent. That traffic is entirely inside your own network, between two of your own servers, and still involves no inbound access from the internet. Section 10.3 explains when this applies.


## 1.3 Three things with confusingly similar names

These three are different things. Mixing them up causes most of the confusion in this type of work.

| **Name**                 | **Where it lives**                 | **Do you install it?**                          |
|--------------------------|------------------------------------|-------------------------------------------------|
| Data Provisioning Server | Inside the SAP HANA Cloud database | No. It is already there. You only switch it on. |
| Data Provisioning Agent  | A server in your own network       | Yes. This is the only software you install.     |
| ECC QAS                  | Your own network                   | No. Nothing at all is installed in ECC.         |

> **Nothing is installed in ECC QAS**
>
> ECC needs configuration only: a technical user with the right authorisations.
>
> The function modules the connection uses are standard SAP and are already in your system.


# 2. The systems involved

These are the actual values for this build, taken from the systems themselves. Keep this page open while you work.

## 2.1 SAP HANA Cloud — the target database

| **Setting**                           | **Value**                  |
|---------------------------------------|----------------------------|
| Database name                         | **vob-hana-dev**           |
| Subaccount subdomain                  | \[SUBACCOUNT-SUBDOMAIN\]   |
| Region                                | Europe (Frankfurt) — eu10  |
| Instance ID                           | \[HANA-INSTANCE-ID\]       |
| SQL endpoint (host and port together) | \[HANA-CLOUD-HOST\]:443    |
| Host only (use this in the agent)     | **\[HANA-CLOUD-HOST\]**    |
| Port                                  | **443**                    |
| Memory                                | 32 GB                      |
| Storage                               | 120 GB                     |
| Compute                               | 2 vCPUs, 1 node            |
| Version                               | 2026.28.16 (QRC 3/2026)    |
| Data Provisioning Server              | **Enabled — already done** |
| Database administrator user           | DBADMIN                    |

> **Good news — one step is already complete**
>
> The Data Provisioning Server on vob-hana-dev is already showing as Enabled.
>
> This is the part inside the database that the agent talks to. If it had been switched off, turning it on would have required a database restart. You can skip that step.


## 2.2 SAP ECC QAS — the source system

| **Setting**        | **Value**              | **Where it came from** |
|--------------------|------------------------|------------------------|
| System ID          | **QAS**                | SAP Logon              |
| Application server | **\[QAS-APP-SERVER\]** | SAP Logon              |
| Instance number    | **01**                 | SAP Logon              |
| Client             | **TO BE CONFIRMED**    | Ask Basis              |
| Technical user     | **TO BE CREATED**      | Basis creates in SU01  |
| Password           | **TO BE SET**          | Basis sets             |

> **Check this with your network team before you start**
>
> QAS sits on a different network range from your other SAP systems.
>
> QAS is on [QAS-APP-SERVER], while DEV, PRD and TST are all on [OTHER-NETWORK-RANGE].
>
> This means the server running the agent may not be able to reach QAS by default, even though it can reach the other systems. Ask the network team to confirm the agent server can reach [QAS-APP-SERVER] before you begin, rather than discovering it halfway through.


## 2.3 Your other SAP systems — for reference only

These are listed so there is no doubt about which system this guide uses. We are connecting QAS only.

| **System**         | **System ID** | **Server**             | **Instance** | **Used in this guide?** |
|--------------------|---------------|------------------------|--------------|-------------------------|
| Jones SAP Hana DEV | DEV           | \[DEV-APP-SERVER\]     | 01           | No                      |
| Jones SAP Hana PRD | PRD           | \[PRD-APP-SERVER\]     | 01           | No                      |
| Jones SAP Hana QAS | **QAS**       | **\[QAS-APP-SERVER\]** | **01**       | **YES**                 |
| Jones SAP Hana TST | TST           | \[TST-APP-SERVER\]     | 01           | No                      |

# 3. Before you start — what you need to collect

Collect all of these before beginning. Waiting on one of them halfway through is what turns an afternoon of work into a week.

## 3.1 From your Basis team

| **What to ask for**                   | **Why it is needed**                                              |
|---------------------------------------|-------------------------------------------------------------------|
| The client number for ECC QAS         | The agent must log in to a specific client                        |
| A technical user created in SU01      | The agent logs in to ECC as this user to read data                |
| The password for that user            | Entered into the connection settings                              |
| Confirmation of the user type         | A System or Communication user does not expire; a Dialog user may |
| Confirmation of support package level | Some agent versions have a minimum level on the ECC side          |

**Wording you can send to Basis:**

> We are connecting a SAP HANA Smart Data Integration Data
>
> Provisioning Agent to ECC QAS using the ABAP adapter.
>
> Please create a technical user in QAS (SU01) with:
>
> \- S_RFC authorisation for the function groups the adapter calls
>
> \- Read authorisation for the data to be extracted
>
> Please also confirm:
>
> \- The client number we should connect to
>
> \- The user type you recommend (System / Communication / Dialog)
>
> \- That our support package level meets the agent prerequisites
>
> Nothing is being installed in ECC. This is configuration only.

> **A note on using SAP_ALL for testing**
>
> SAP_ALL will work, and it is a common shortcut. There are two reasons not to use it.
>
> First, QAS normally holds a refreshed copy of production data. A SAP_ALL account there carries the same exposure as production, with less scrutiny.
>
> Second, and more practically: SAP_ALL hides what the connection actually needs. It works, you move on, and later when someone restricts it, it breaks with no record of what was required.
>
> The better approach is to start restricted. If it fails, Basis runs a trace with transaction ST01 while you retry, and the trace names the exact authorisation that was missing. Two rounds of that usually produces a correct, minimal user.
>
> If you are under time pressure, use SAP_ALL to prove the connection works today, then immediately repeat with a restricted user and trace. Do not skip the second half.


## 3.2 From your network team

| **What to ask for**                                        | **Why it is needed**                                                    |
|------------------------------------------------------------|-------------------------------------------------------------------------|
| Your corporate public IP address                           | The cloud database will only accept connections from addresses you list |
| Confirmation that outbound port 443 is open                | This is the only connection the agent makes to the internet             |
| Whether outbound traffic uses a proxy                      | If it does, the agent needs to be told about it                         |
| Confirmation the agent server can reach \[QAS-APP-SERVER\] | QAS is on a different network range from your other systems             |

*Your "corporate public IP address" means the address your data centre appears as when it connects out to the internet. It is not the internal address of any server. Your network team will know it.*

## 3.3 From SAP

- The Data Provisioning Agent installer. Download it from the SAP Software Download Center and search for IMDB_DPAGENT. You need an S-user to log in.

## 3.4 A server to run the agent on

- Windows or Linux, inside your own network

- Able to reach ECC QAS on \[QAS-APP-SERVER\]

- Able to reach the internet on port 443 outbound

- A modest specification is fine. The agent relays data; it does not process it.

# 4. Part A — Prepare the SAP HANA Cloud database

|                                                                 |
|-----------------------------------------------------------------|
| **WHERE YOU DO THIS: SAP HANA Cloud Central, in a web browser** |

In this part you check one setting, allow your network to connect, and create one database user. Nothing here touches ECC.

## 4.1 Open SAP HANA Cloud Central

1.  Open the SAP BTP Cockpit in your browser.

2.  Open the subaccount containing the new database.

3.  In the left menu, click Instances and Subscriptions.

4.  Under the Subscriptions heading, find SAP HANA Cloud.

5.  Click the three dots button at the end of that row.

6.  Click Go to Application.

SAP HANA Cloud Central opens, showing your instances. You should see vob-hana-dev with a green Running status.

## 4.2 Confirm the Data Provisioning Server is switched on

This is the part inside the database that the agent connects to. Without it, the agent has nothing to talk to.

1.  Click the instance name vob-hana-dev.

2.  Click the Configuration tab.

3.  Scroll down to the section headed Advanced Settings, then Additional Features.

4.  Find the line Data Provisioning Server.

> **On your system this already says Enabled**
>
> You can move straight to the next section.
>
> If it ever says Disabled on another database, the fix is: Manage Configuration, then the Advanced Settings tab, switch it on, then Review and Save. Be aware that this restarts the database, so plan when you do it.


## 4.3 Allow your network to connect

By default the database only accepts connections from applications running inside SAP's own cloud. Your agent sits in your building, so it arrives from outside and is refused. You must add your address to the allowed list.

1.  With vob-hana-dev selected, click Manage Configuration at the top right.

2.  Click the Connections tab.

3.  Find the section Allowed connections.

4.  Select the third option: "Allow specific IP addresses and IP ranges (in addition to Cloud Foundry in BTP)".

5.  In the box that appears, type your corporate public IP address.

6.  Click Review and Save.

This change takes effect immediately and does not restart the database.

> **This is the most common first failure**
>
> If you skip this step, the agent connection in Part D will fail with an error that reads: Failed to connect to server SAP DBTech.
>
> That message does not mention firewalls or addresses, which is why it sends people looking in the wrong place. If you see it, come back here.


## 4.4 Create the database user that the agent will use

The agent needs an account in the database so it can register itself. You create one user here. Do not create a second one — the next part explains why.

1.  In the left menu of SAP HANA Cloud Central, click SQL Console.

2.  Check the top right of the console. It must say Connected to: vob-hana-dev, and the current user must be DBADMIN.

3.  Type or paste the two statements below, replacing the password with one of your own.

4.  Click Run.

> CREATE USER \[AGENT_ADMIN_USER\] PASSWORD "YourPassword1"
>
> NO FORCE_FIRST_PASSWORD_CHANGE;
>
> GRANT AGENT ADMIN, ADAPTER ADMIN TO \[AGENT_ADMIN_USER\];
>
> GRANT OPERATOR ON USERGROUP DEFAULT TO \[AGENT_ADMIN_USER\];

**What each part of this does:**

| **Part of the statement**               | **What it means**                                                                                                                            |
|-----------------------------------------|----------------------------------------------------------------------------------------------------------------------------------------------|
| CREATE USER \[AGENT_ADMIN_USER\]        | Creates a new database account with that name                                                                                                |
| PASSWORD "YourPassword1"                | Sets its password. Choose your own and write it down.                                                                                        |
| NO FORCE_FIRST_PASSWORD_CHANGE          | Stops the account demanding a new password at first login. A program cannot answer that prompt, so without this the connection simply fails. |
| GRANT AGENT ADMIN                       | Allows this account to register an agent                                                                                                     |
| GRANT ADAPTER ADMIN                     | Allows this account to register adapters                                                                                                     |
| **GRANT OPERATOR ON USERGROUP DEFAULT** | Allows this account to create other database users. Explained below.                                                                         |

> **The third statement is easy to miss, and the build stops without it**
>
> In Part D the configuration tool creates a second database account for itself. To create any account, the tool has to have permission over the group the new account will belong to. Every new account goes into a group called DEFAULT.
>
> Think of DEFAULT as a filing drawer. Having permission to create users is not enough — you also need to be allowed to put something in that drawer.
>
> Without this grant the tool gets as far as connecting, then refuses with:
>
> Ensure that the object privilege [OPERATOR] on USERGROUP DEFAULT is granted to agent admin HANA user [[AGENT_ADMIN_USER]]
>
> This statement is not in the EY infrastructure guide and was not in version 1.0 of this document.


**To confirm the grant worked, run the check below. The agent runs this exact query itself, so if it returns a row the agent will be satisfied.**

> SELECT PRIVILEGE FROM PUBLIC.EFFECTIVE_PRIVILEGES
>
> WHERE IS_VALID = 'TRUE'
>
> AND USER_NAME = '\[AGENT_ADMIN_USER\]'
>
> AND PRIVILEGE = 'OPERATOR'
>
> AND OBJECT_NAME = 'DEFAULT'
>
> AND OBJECT_TYPE = 'USERGROUP';

Expected result: one row, containing the word OPERATOR.

> **Do not create a second user for messaging**
>
> The agent uses two accounts: one to register itself, and one to hold its connection open. You have just created the first.
>
> The second one must be created by the configuration tool in Part D, not by you. There is no SQL command that grants it the correct permissions — attempting it produces the error: invalid user privilege: AGENT MESSAGING.
>
> When the tool asks whether to create the user, answer true and it will set it up correctly.


## 4.5 Copy the connection address

1.  Go back to the Instances list.

2.  Click vob-hana-dev.

3.  Click Copy SQL Endpoint at the top right.

4.  Paste it into Notepad so you have it to hand.

For this database it is:

> \[HANA-CLOUD-HOST\]:443

You will be asked for the host and the port separately, so split it at the colon:

| **You will be asked for** | **Enter this**      |
|---------------------------|---------------------|
| Host name                 | \[HANA-CLOUD-HOST\] |
| Port                      | 443                 |

# 5. Part B — Prepare SAP ECC QAS

|                                                                     |
|---------------------------------------------------------------------|
| **WHERE YOU DO THIS: SAP ECC QAS — your Basis team does this work** |

Nothing is installed in ECC. The only thing needed is a user account with the right permissions, created by your Basis team.

## 5.1 What Basis needs to create

| **Setting**   | **What to use**                                    |
|---------------|----------------------------------------------------|
| Transaction   | SU01                                               |
| System        | ECC QAS                                            |
| User name     | **\[ECC_TECH_USER\]**                              |
| User type     | **System**                                         |
| Client        | **300**                                            |
| Authorisation | S_RFC plus read access to the data being extracted |
| Password      | Set in SU01, recorded in section 13                |

*The values above are the ones actually used on the QAS build in December 2026.*

> **Why the user type matters**
>
> A System or Communication user cannot be used to log in interactively, and is not subject to password expiry rules.
>
> A Dialog user can expire. If that happens, the connection stops working at an unpredictable moment, and the cause is not obvious from the error.
>
> Let Basis make the final decision, as some ABAP calls behave differently by user type. If the connection fails on user type, the error will make that clear.


## 5.2 If the connection later fails on permissions

If you reach Part G and the browsing returns nothing, or returns an authorisation error, the quickest way to resolve it is a trace rather than guesswork.

1.  Ask Basis to start a trace in ECC QAS using transaction ST01, filtered to the technical user.

2.  You retry the connection or the browse while the trace is running.

3.  Basis stops the trace and reads it. It names the exact authorisation object that was checked and failed.

4.  Basis adds that one authorisation.

5.  Repeat if needed. Two rounds is usually enough.

This gives you a correct and minimal user, and a written record of what was required — which is worth having when the production version of this is built later.

# 6. Part C — Install the Data Provisioning Agent

|                                                                               |
|-------------------------------------------------------------------------------|
| **WHERE YOU DO THIS: The server in your own network that will run the agent** |

This is the only software installation in the whole guide.

## 6.1 Prepare the folder

1.  Log on to the server that will run the agent.

2.  Create a new folder: C:\usr\sap\dataprovagent

3.  Unzip the installer you downloaded from SAP into a temporary folder.

## 6.2 Run the installer

1.  Find the file hdbsetup.exe in the unzipped folder.

2.  Right-click it and choose Run as administrator.

3.  Click Yes on the Windows prompt that asks to allow the application.

4.  Select the option Install new SAP HANA Data Provisioning Agent.

5.  For the installation path, enter C:\usr\sap\dataprovagent

6.  Click Next.

## 6.3 Fill in the installation settings

The next screen asks for several values. Use these:

| **Field on screen**                 | **What to enter**            | **What it is**                                      |
|-------------------------------------|------------------------------|-----------------------------------------------------|
| Agent Unique Name                   | dpagent_jeg_ecc_qas          | The name the cloud database will know this agent by |
| Domain / Username for Agent Service | Your Windows service account | The Windows account the agent runs under            |
| Password for Agent service user     | That account's password      |                                                     |
| Password Confirmation               | The same again               |                                                     |
| Agent Listener Port                 | 5050                         | Leave the default                                   |
| Agent Administration Port           | 5051                         | Leave the default                                   |
| Custom JRE                          | Leave empty                  | The installer finds the right Java itself           |

1.  Click Next.

2.  Review the summary screen and click Install.

3.  When it finishes, click Finish.

## 6.4 Check the installation worked

1.  Open the folder C:\usr\sap\dataprovagent. It should now contain many folders and files.

2.  Open Windows Services.

3.  Find the SAP HANA Data Provisioning Agent service and confirm it shows as Running.

If the service is not there, the installation did not register it. Resolve that before continuing — nothing below will work.

## 6.5 If the service will not start

This is the first place the build is likely to stop. There are three different failures and they look similar on screen, so read the number.

| **Return code** | **What it means**            | **What to do**                                                                                                                           |
|-----------------|------------------------------|------------------------------------------------------------------------------------------------------------------------------------------|
| **5**           | Access denied                | Your Command Prompt is not running as administrator. Close it, right-click Command Prompt, choose Run as administrator, and start again. |
| **1068**        | A dependency would not start | Almost always the service logon account, not a dependency. See below.                                                                    |
| **1069**        | Logon failure                | Wrong password on the service account, or the account is locked.                                                                         |
| **0**           | Started successfully         | Carry on to Part D.                                                                                                                      |

> **Return code 1068 is misleading — read this before changing anything**
>
> Windows reports 1068 as a dependency failure. If you open the service properties and look at the Dependencies tab, you will see two entries: Ancillary Function Driver for Winsock, and TCP/IP Protocol Driver.
>
> Both of those are always running. They are not the problem, and checking them wastes time.
>
> On the QAS build the actual cause was the Windows account the service runs under. It had been set to a corporate domain account during installation. A domain account needs the Log on as a service right on that machine, and corporate policy often removes it.
>
> The fix was to switch the service to a local administrator account on the same machine. The service then started with return code 0 immediately, with no other change.


### How to change the service logon account

1.  Press the Windows key, type services.msc and press Enter.

2.  Find the service whose name contains your agent name — for example SAP_HANA_SDI_Agent_Service_Daemon_dpagent_jeg_ecc_qas.

3.  Right-click it and choose Properties.

4.  Click the Log On tab.

5.  Select This account.

6.  Enter a local administrator account on that machine. Put a dot and a backslash in front of the name so Windows knows it is local and not a domain account — for example `.\[local-admin-account]`

7.  Enter the password twice.

8.  Click OK, then start the service.

> **The dot-backslash matters**
>
> Typing [local-admin-account] on its own may be read as a domain account, which is the problem you are trying to get away from.
>
> The dot before the backslash means this computer.


> **For a permanent installation, do this properly**
>
> A local administrator account is the right answer for getting a test running today. It is not the right answer for a production agent.
>
> For a permanent build, ask your Windows team for a dedicated service account that has been granted the Log on as a service right on that server, with a password that does not expire.


# 7. Part D — Connect the agent to the cloud database

|                                                             |
|-------------------------------------------------------------|
| **WHERE YOU DO THIS: A command window on the agent server** |

## 7.1 Open the configuration tool

1.  On the agent server, open a Command Prompt as administrator.

2.  Change to the agent folder by typing the command below and pressing Enter.

> cd C:\usr\sap\dataprovagent\bin

3.  Start the configuration tool by typing the command below and pressing Enter.

> agentcli.bat --configAgent

A numbered menu appears on screen.

## 7.2 Check the agent is running

1.  Type 1 and press Enter. This is Agent Status.

2.  If it reports that the agent is stopped, go back and type 2, then Enter, to start it.

## 7.3 If your network uses a proxy, set it up now

Only do this if your network team confirmed that outbound traffic goes through a proxy. If you skip it when it is needed, the next step fails with a timeout that looks like a completely different problem.

1.  Type 6 and press Enter. This is Configure DPAgent HTTP(S) Proxy Authentication.

2.  Enter the proxy details your network team gave you.

## 7.4 If your company inspects secure web traffic, import its certificate now

Do this before you try to connect. If your company uses a web security product such as Zscaler, Netskope or a corporate proxy that inspects encrypted traffic, the connection in section 7.5 will fail without it — and the error will point at the database rather than at the real cause.

### What is actually happening

When a program connects securely to a server on the internet, the server proves who it is by presenting a certificate. The program checks that certificate against a list of trusted issuers it already holds.

A web security product sits in the middle of that conversation and opens it up so it can inspect the contents. To do that, it replaces the real certificate with one of its own. Your company has already added its certificate to the trusted list on Windows, which is why your web browser is perfectly happy and shows no warning at all.

The agent is written in Java, and Java does not use the Windows list. It keeps its own separate list, in a file. That file knows nothing about your company, so it sees an unknown certificate and refuses the connection.

> **An analogy, and where it stops working**
>
> Windows has a guest list for the building. Java runs its own door and keeps its own guest list. Adding a name to the building list does nothing for Java's door.
>
> Where the analogy breaks down: this is not a sign that anything is wrong or that anyone is being blocked improperly. The web security product is doing exactly what your company installed it to do. You are simply telling one more program that it is expected.


### The errors you get without this

> Failed to connect to SAP HANA server via JDBC
>
> Received fatal alert: certificate_unknown
>
> PKIX path building failed:
>
> unable to find valid certification path to requested target

Nothing in that text mentions a proxy, a firewall or your company. It reads like a problem with the database. It is not — the database is fine and your password is fine.

### Step 1 — Confirm this is what is happening

Before changing anything, prove it. Open Windows PowerShell on the agent machine and run the commands below, replacing the host name with your own.

> \$c = New-Object System.Net.Sockets.TcpClient('HOSTNAME', 443)
>
> \$s = New-Object System.Net.Security.SslStream(\$c.GetStream())
>
> \$s.AuthenticateAsClient("HOSTNAME")
>
> \$s.RemoteCertificate.Issuer

Read the last line of output. If it names SAP or a public certificate authority such as DigiCert, this section does not apply to you — skip it. If it names your company's web security product, carry on.

**On the QAS build the output was:**

> CN="Zscaler Intermediate Root CA (zscaler.net)", O=Zscaler Inc.

That single line is the whole diagnosis. It took five minutes and replaced an hour of guessing.

### Step 2 — Export the certificate from Windows

1.  Press the Windows key, type certmgr.msc and press Enter.

2.  In the left panel, open Trusted Root Certification Authorities, then Certificates.

3.  Find the certificate belonging to your web security product — the name will match what PowerShell reported above.

4.  Right-click it, choose All Tasks, then Export.

5.  Click Next. Choose Base-64 encoded X.509 (.CER). Click Next.

6.  Save it as C:\temp\corproot.cer and click Finish.

### Step 3 — Back up the agent's certificate file

Do this before changing it. It takes one command and means any mistake is reversible.

> copy C:\usr\sap\dataprovagent\ssl\cacerts
>
> C:\usr\sap\dataprovagent\ssl\cacerts.backup

### Step 4 — Import the certificate into the agent

The agent ships with its own copy of Java, and that copy includes the tool for this job. Use that one rather than any other Java you may have installed.

Confirm where it is:

> dir /s /b C:\usr\sap\dataprovagent\keytool.exe

On the QAS build it was at:

> C:\usr\sap\dataprovagent\sapjvm\bin\keytool.exe

**Now run the import, as one command on one line:**

> C:\usr\sap\dataprovagent\sapjvm\bin\keytool.exe -importcert
>
> -alias corproot
>
> -file C:\temp\corproot.cer
>
> -keystore C:\usr\sap\dataprovagent\ssl\cacerts

| **It asks**             | **You answer** |
|-------------------------|----------------|
| Enter keystore password | **changeit**   |
| Trust this certificate? | **yes**        |

> **changeit really is the password**
>
> It is the standard default password for a Java certificate file, used by every Java installation everywhere. It is not a placeholder and it is not a mistake in this document. Type it exactly.
>
> The file contains only public certificates — a list of issuers to trust. There are no passwords or keys of yours in it.


**You are looking for this response:**

> Certificate was added to keystore

### Step 5 — Restart the agent

The certificate file is read when the agent starts, so the change does not take effect until it does.

1.  In the configuration tool, choose Start or Stop Agent.

2.  Stop the agent. Wait until it has fully stopped.

3.  Start it again and wait for Agent was started successfully.

> **Wait for it before doing anything else**
>
> If you move on too quickly, the next step fails with: Failed to read secure properties. Ensure that the agent is running and try again.
>
> That message is not a new problem. It means the tool reached the agent before the agent had finished starting. Wait and repeat.
>
> If the stop reports Agent did not shutdown completely, check whether the process is really gone by running: tasklist | findstr /i dpagent — no output means it has stopped.


> **The permanent fix, which is not yours to make**
>
> Importing the certificate solves it for this one machine. Every future agent, on every future server, will hit exactly the same wall.
>
> Ask your IT security team to add *.hanacloud.ondemand.com to the inspection bypass list on the web security product. Once that is done, no certificate import is needed anywhere.
>
> Raise this as a separate request. It is worth doing, and it is not a reason to hold up today's work.


## 7.5 Connect to the database

1.  Type 7 and press Enter. This is Connect the Configuration Tool to SAP HANA.

2.  Type 1 and press Enter. This is Connect to SAP HANA Cloud via JDBC.

The tool now asks you questions one at a time. Answer them as follows:

| **The tool asks for**           | **You enter**                                  |
|---------------------------------|------------------------------------------------|
| Host name                       | \[HANA-CLOUD-HOST\]                            |
| Port                            | 443                                            |
| HANA user name                  | \[AGENT_ADMIN_USER\]                           |
| Password                        | The password you set in section 4.4            |
| Agent messaging user name       | \[AGENT_MESSAGING_USER\]                       |
| Create a new user?              | **true**                                       |
| Password for the messaging user | Choose one and write it down                   |
| Use encrypted JDBC connection   | true                                           |
| Use X509 client certificate     | false                                          |
| Use proxy server                | false, unless your network team said otherwise |

> **Answer "true" to creating the user**
>
> This is deliberate. The messaging account needs specific permissions, and the tool knows what they are.
>
> There is no SQL command you can run by hand that sets this up correctly.


> **If it refuses at this point with a privilege error**
>
> Ensure that the object privilege [OPERATOR] on USERGROUP DEFAULT is granted to agent admin HANA user [[AGENT_ADMIN_USER]]
>
> You missed the third statement in section 4.4. Run it now in the SQL Console, then come straight back and repeat this step.
>
> No restart is needed. The permission lives in the database, not in a file the agent reads when it starts.


> **A note about the menu numbers**
>
> The numbers above match the agent version in use at Jones. Other versions arrange the menu differently.
>
> Always read the words on screen rather than relying on the number.


# 8. Part E — Register the agent and the adapter

|                                                                    |
|--------------------------------------------------------------------|
| **WHERE YOU DO THIS: The same command window on the agent server** |

Registering means telling the cloud database that this agent exists and may connect.

## 8.1 Register the agent

1.  Type 8 and press Enter. This is Agent Registration.

2.  Choose Register Agent.

3.  When asked for the agent name, enter dpagent_jeg_ecc_qas — exactly the same name you used during installation. The tool proposes a shortened default such as dpagent_192. Do not accept it.

4.  When asked for the host name, enter the IP address of the agent server itself. The tool usually proposes the correct one.

You are looking for: Agent 'dpagent_jeg_ecc_qas' successfully registered.

> **If the agent is on a laptop or any machine using DHCP, read this**
>
> The address you just registered is stored in the database. The agent stops working the moment that machine is given a different address — which happens when a laptop moves between home and office, or simply reconnects.
>
> The failure looks like a dead connection with no obvious cause, so it is worth knowing in advance.
>
> If the address changes, register the agent again with the new one. For anything permanent, run the agent on a server with a fixed address.


## 8.2 Register the ABAP adapter

An adapter is a plug-in inside the agent that knows how to talk to one particular kind of system. The ABAP adapter is the one that speaks to SAP systems like ECC.

1.  Type 9 and press Enter. This is Adapter Registration.

2.  Type 1 and press Enter. This is Display Adapters. It lists every adapter the agent has, with a Registered column showing No against all of them.

3.  Read the list and find the exact spelling of the one you want. It will be ABAPAdapter.

4.  Press Enter to return to the menu, then type 2 and press Enter. This is Register Adapter.

5.  Type the adapter name exactly: ABAPAdapter. It is typed in, not chosen from a list, and the capital letters matter.

You are looking for: Adapter 'ABAPAdapter' successfully registered.

> **Display the list first, every time**
>
> It costs five seconds and removes any doubt about spelling. On the QAS build the agent had 29 adapters available.
>
> It is a better habit than trusting a name written in a document — including this one.


> **Select ABAPAdapter, not HanaAdapter**
>
> Most tutorials and walkthroughs demonstrate HanaAdapter, because it is the simplest example.
>
> That is not the one you need. HanaAdapter connects to another HANA database. ABAPAdapter is the one that connects to an SAP ABAP system such as ECC.


# 9. Part F — Prove it worked

|                                                                     |
|---------------------------------------------------------------------|
| **WHERE YOU DO THIS: SQL Console on vob-hana-dev, in your browser** |

Check from the database, not from the agent. The agent tool reporting that it is running only proves a Windows service started. It does not prove the cloud database knows anything about it.

## 9.1 Run the two checks

1.  Open the SQL Console on vob-hana-dev and run the first statement.

> SELECT \* FROM SYS.M_AGENTS;

Expected result: one row for dpagent_jeg_ecc_qas, with a recent value in LAST_CONNECT_TIME. The agent also reports its memory figures back, which it could only do over a working connection.

2.  Run the second statement.

> SELECT ADAPTER_NAME, IS_SYSTEM_ADAPTER, OWNER_NAME
>
> FROM SYS.ADAPTERS
>
> WHERE ADAPTER_NAME = 'ABAPAdapter';

Expected result: one row, with IS_SYSTEM_ADAPTER showing FALSE and OWNER_NAME showing \[AGENT_ADMIN_USER\].

> **Use SELECT * on system views rather than naming columns**
>
> Column names on these views are not what you would guess and they differ between versions. On the QAS build, SELECT AGENT_NAME, HOST, PORT FROM SYS.M_AGENTS failed outright — there is no column called HOST.
>
> Run SELECT * first, read the column names that come back, then write a narrower query if you want one. It is faster than being wrong twice.
>
> The same applies to PSES, where the column is NAME and not PSE_NAME.


> **FALSE is the detail that matters on the second query**
>
> The database ships with built-in adapters of its own, with names such as abapodbc, hanaodbc and iqodbc. All of those show IS_SYSTEM_ADAPTER as TRUE and are owned by SYS.
>
> FALSE means the adapter was contributed by your agent. That is the one you registered.
>
> Do not be misled by abapodbc in the unfiltered list. It is named ABAP, it looks exactly like what you want, and it is a completely different mechanism — it reaches ABAP over a web service on port 443 and does not use your agent at all. That web service exists on S/4HANA, not on ECC.


> **Why the filter on the second query**
>
> The database comes with a number of built-in adapters already present, with names such as abapodbc, hanaodbc and iqodbc.
>
> Those are a different mechanism and are not the adapter you registered. Filtering them out leaves only adapters that came from an agent, which is what you want to see.
>
> Do not be misled by abapodbc appearing in the unfiltered list. It looks relevant and is not.


**If both queries return what is expected, the connection between your network and the cloud database is working. The hard part is done.**

# 10. Part G — Create the remote source

|                                                                    |
|--------------------------------------------------------------------|
| **WHERE YOU DO THIS: SAP HANA Database Explorer, in your browser** |

A remote source is a named connection that runs from the cloud database, through the agent, into ECC QAS. You create it once, and everything afterwards refers to it by name.

## 10.1 Open Database Explorer

1.  In SAP HANA Cloud Central, click the instance vob-hana-dev.

2.  Click Actions.

3.  Click Open in SAP HANA Database Explorer.

## 10.2 Add the remote source

1.  In the panel on the left, find the entry Remote Sources.

2.  Right-click it.

3.  Click Add Remote Source.

Fill in the form as follows:

| **Field**          | **Value**                 | **Note**                                        |
|--------------------|---------------------------|-------------------------------------------------|
| Source Name        | ECC_QAS                   | Any name you like — this is the one used        |
| Adapter Name       | **ABAPAdapter**           | Must be this one                                |
| Source Location    | agent                     | Then pick dpagent_jeg_ecc_qas from the dropdown |
| Connection Type    | Custom Application Server | Not a message server                            |
| Application Server | **\[QAS-APP-SERVER\]**    | ECC QAS                                         |
| Instance Number    | **01**                    | ECC QAS                                         |
| Client             | **300**                   | ECC QAS                                         |
| Language Code      | EN                        |                                                 |
| **Streaming Read** | **Off**                   | Read section 10.3 before changing this          |
| Credentials Mode   | Technical User            | Leaving it as None greys out the username field |
| User Name          | \[ECC_TECH_USER\]         | Created by Basis in Part B                      |
| Password           | Its password              |                                                 |

Leave everything else at its default — Connections Pool Size, Connections Limit, Batch size, RFC Unicode, RFC serialization, SNC Mode and the rest. None of them need changing for this.

> **Credentials Mode starts at None**
>
> While it says None, the User Name box is greyed out and cannot be typed in. That is not a fault — change the mode to Technical User and the box becomes available.


## 10.3 Streaming Read and the three gateway fields

This section replaces the advice given in version 1.0 of this document, which was wrong. It cost most of a morning on the QAS build and had previously blocked the same work on TST.

### The rule

Streaming Read On **requires** all three gateway fields — gwhost, gwserv and rfcDest — to be filled in. Streaming Read Off requires all three to be empty.

There is no combination where streaming is on and the gateway fields are blank. Version 1.0 of this guide told you to leave the fields empty without telling you to turn streaming off, and streaming is on by default.

### Why streaming needs them

Without streaming, the agent asks ECC for data and ECC answers on the same connection. One conversation, one direction, opened by the agent.

With streaming, ECC pushes data to the agent on a connection that ECC itself opens. For that, ECC has to be told where to push it — which is what the gateway host, gateway service and RFC destination describe. This is also why EY's own setup deck asks for a port to be opened towards the agent machine. That request is genuine; it is ECC reaching the agent inside your network, not anything reaching in from the internet.

### What it looks like when you get it wrong

In SAP HANA Database Explorer you expand a folder under the remote source and get a single blank row. No error. No warning. Nothing in the Exceptions tab.

The browser quietly discards the error. Section 11.1 shows how to see what it is actually hiding.

**The error being hidden is:**

> Cannot get remote source objects:
>
> DPAdapterAccess::BrowseMetadata:\[Adapter error\]
>
> Streaming configuration error: Incomplete set of the
>
> gateway properties ('gwhost', 'gwserv', 'rfcDest').

The first word of the message is the clue, and it is easily read past. It is a streaming configuration error. The gateway fields are mentioned because streaming is what needs them.

> **For this build: turn Streaming Read off**
>
> Set Streaming Read to Off and leave gwhost, gwserv and rfcDest all empty.
>
> This is correct for browsing ECC and for reading small and medium tables, which is everything in this guide.
>
> The trade-off: without streaming, the agent gathers a result in its own memory before passing it on. That is fine for a table such as T024. It would matter on EKPO.


> **If you need streaming later**
>
> Switching it on is not just a dropdown. It needs a destination of type TCP/IP registered server program created in ECC using transaction SM59, the gateway host and gateway service for that ECC instance, and the agent machine reachable from ECC on the agent port.
>
> Check SAP's current documentation for the exact values before configuring it, rather than working from this document. It was not done on this build and the values here would be guesswork.
>
> Real-time replication is the reason to do it. Browsing and profiling are not.


1.  Click Create.

If it saves, the whole chain works. Creating the remote source makes HANA send the connection details down to your agent, which opens an RFC connection to ECC and logs in. Nothing is stored unless that succeeds — so this one click tests the network path, the user, the password, the client and the authorisations all at once.

> **The red asterisk on RFC Destination is misleading**
>
> The form marks RFC Destination as a required field. With Streaming Read off it is not, and the remote source saves perfectly well with it empty.
>
> Leave it blank and click Create.


# 11. Part H — Run a test, then build the index

|                                                                    |
|--------------------------------------------------------------------|
| **WHERE YOU DO THIS: SAP HANA Database Explorer, in your browser** |

Version 1.0 had these the other way round. Prove one table reads first. The index is a convenience, it takes a long time to build, and on the TST system it was the step that got stuck.

## 11.1 Check the browse works, from SQL rather than the browser

Do this before clicking anything. The browser hides errors; this does not.

1.  Open a SQL Console on vob-hana-dev and run:

> CALL PUBLIC.GET_REMOTE_SOURCE_OBJECT_TREE('ECC_QAS', '', ?, ?);

Expected result: four rows — Extractors, BAPI, ABAPTABLES and ABAPTABLES_APPLHIER.

2.  Now go one level deeper:

> CALL PUBLIC.GET_REMOTE_SOURCE_OBJECT_TREE('ECC_QAS', 'ABAPTABLES', ?, ?);

Expected result: 27 rows, one folder per letter A to Z plus one for names beginning with a slash.

> **This is the single most useful diagnostic in this document**
>
> It makes exactly the same call the Database Explorer makes when you click the arrow next to a folder — but it shows you the error instead of swallowing it.
>
> The second argument is the folder being opened. Empty means the top level.
>
> On the QAS build the browser showed one blank row and nothing else. This statement returned the real reason in a single line. If anything goes wrong while browsing, come here first.


## 11.2 Create one test table

Do this before telling anyone the connection works.

1.  Click the remote source ECC_QAS to open it.

2.  On the Remote Objects tab, expand the folder named ABAP Tables by table name, then the folder T.

3.  Find T024. There is also a search box at the top right.

4.  Tick the checkbox for that one row only.

5.  Click Create Virtual Object(s).

6.  Check the name it proposes before you confirm — see the note below.

A virtual table is a table in the cloud database that holds no data of its own. Each time you query it, it fetches the rows from ECC live and then discards them. Nothing is copied and nothing is stored.

> **The name it gives the table is not the one you expect**
>
> It uses the table description, not the table name. T024 came out as: T024 - Purchasing Groups
>
> Spaces and a hyphen in a table name mean every query needs double quotes around it, forever.
>
> Either change the name in the dialog before confirming, or rename it afterwards.


To rename it afterwards:

> RENAME TABLE "DBADMIN"."T024 - Purchasing Groups"
>
> TO "DBADMIN"."V_T024";

To find out what any virtual table was actually called:

> SELECT \* FROM SYS.VIRTUAL_TABLES;

## 11.3 Run the test

1.  Open a SQL Console on vob-hana-dev and run:

> SELECT \* FROM "DBADMIN"."V_T024";

Expected result on the QAS build: rows with MANDT showing 300, and purchasing group codes.

**If rows come back, the whole chain is working: ECC QAS to agent to HANA Cloud.**

Check MANDT in the output. It confirms you are reading the client you intended, which nothing earlier in the build proves.

## 11.4 The dictionary, if you want it

The dictionary is a stored list of every object in ECC, so that searching is fast instead of asking ECC each time. It is a convenience and nothing in this guide depends on it.

1.  Open the remote source ECC_QAS.

2.  Scroll down to the section headed Dictionary.

3.  Click Create Dictionary.

4.  Click Refresh Status every few minutes until it reports that it has finished.

> **Build it last, not first**
>
> It takes a long time on an ECC system, and while it runs you learn nothing about whether the connection works.
>
> On the TST system it was left showing update in progress and no tables ever appeared. That was blamed on the dictionary at the time. The real cause was the Streaming Read setting in section 10.3.
>
> Prove a table reads first. Then, if browsing is slow, build the dictionary.


> **Why T024 specifically**
>
> T024 is the purchasing groups table. It has a few dozen rows, contains nothing sensitive, and the query is trivial.
>
> Do not test with a large table. A virtual table reads live from ECC every time it is queried, so a careless query against a big table puts real load on the QAS system.


> **One thing to avoid when browsing**
>
> Some folders contain objects with names like CL_PPH_READ_MASTER=>CALC_FIXTR=>P00000#tft#20150701172905.
>
> Those are pieces of ABAP code, not data tables. The #tft# in the name is the giveaway.
>
> Trying to create a virtual table from one produces an unhelpful browser error reading: Cannot read properties of undefined.
>
> Stay in the folder named ABAP Tables by table name and you will not meet them.


# 12. If something goes wrong

Listed roughly in the order of the build. Everything marked as encountered actually happened on the QAS build or the earlier TST one.

## 12.1 Installing and starting the agent

| **What you see**                  | **What it actually means**                                                       | **What to do**                                                                 |
|-----------------------------------|----------------------------------------------------------------------------------|--------------------------------------------------------------------------------|
| Start Service return code: 5      | Access denied. Your command window is not elevated.                              | Close it. Right-click Command Prompt, Run as administrator. Encountered.       |
| Start Service return code: 1068   | Reported as a dependency failure. It is almost always the service logon account. | Section 6.5. Do not waste time on the Dependencies tab. Encountered.           |
| Start Service return code: 1069   | Logon failure on the service account                                             | Wrong password, or the account is locked.                                      |
| Agent did not shutdown completely | The stop command returned before the process ended                               | Run tasklist \| findstr /i dpagent — no output means it has gone. Encountered. |

## 12.2 Connecting the agent to the database

| **What you see**                                                              | **What it actually means**                                                        | **What to do**                                                          |
|-------------------------------------------------------------------------------|-----------------------------------------------------------------------------------|-------------------------------------------------------------------------|
| certificate_unknown                                                           | Your company inspects secure traffic and the agent does not trust its certificate | Section 7.4. Nothing is wrong with the database. Encountered.           |
| PKIX path building failed                                                     | The same thing, worded differently                                                | Section 7.4. Encountered.                                               |
| Ensure that the object privilege \[OPERATOR\] on USERGROUP DEFAULT is granted | The agent admin user cannot create the second account it needs                    | Run the third statement in section 4.4. No restart needed. Encountered. |
| Failed to read secure properties                                              | The tool reached the agent before the agent finished starting                     | Stop it, wait, start it, wait again. Encountered.                       |
| invalid user privilege: AGENT MESSAGING                                       | You tried to create the messaging user by hand                                    | Let the tool create it — section 7.5. Encountered on an earlier build.  |
| Failed to connect to server SAP DBTech                                        | Your network address is not on the database allowed list                          | Section 4.3                                                             |
| Connection times out with no SAP error at all                                 | A firewall or proxy is blocking outbound port 443                                 | Network team. If there is a proxy, section 7.3                          |

## 12.3 Registering, and reading from ECC

| **What you see**                                                        | **What it actually means**                                                    | **What to do**                                                                                                          |
|-------------------------------------------------------------------------|-------------------------------------------------------------------------------|-------------------------------------------------------------------------------------------------------------------------|
| Streaming configuration error: Incomplete set of the gateway properties | Streaming Read is on but the gateway fields are empty                         | Set Streaming Read to Off — section 10.3. Encountered on both builds.                                                   |
| A folder expands to a single blank row, with no error anywhere          | The browser is hiding the error above                                         | Run the CALL statement in section 11.1 to see it. Encountered on both builds.                                           |
| invalid column name: HOST                                               | You named a column that does not exist on that system view                    | Run SELECT \* first and read the real column names — section 9.1. Encountered.                                          |
| invalid table name: T024                                                | The virtual table was created under a different name                          | SELECT \* FROM SYS.VIRTUAL_TABLES to find it — section 11.2. Encountered.                                               |
| Agent registers, but no adapters can be listed                          | The Data Provisioning Server is switched off                                  | Section 4.2                                                                                                             |
| Folders are empty and the CALL statement returns an authorisation error | The ECC technical user lacks authorisations                                   | Basis, with an ST01 trace — section 5.2                                                                                 |
| Cannot read properties of undefined                                     | A fault in the web page, not in the database                                  | Reload with Ctrl and F5. Often caused by trying to create a virtual table from an ABAP code object rather than a table. |
| There are no active remote subscriptions                                | Informational. It refers to real-time replication, which you have not set up. | Ignore it unless something you actually tried has failed                                                                |

> **When reporting a problem to anyone**
>
> Send the exact error text, not a summary of it.
>
> The precise wording is usually enough on its own to identify which row of the table above you are in. A paraphrase rarely is.


# 13. Record of what was configured

Completed from the QAS build on 14 December 2026. When something breaks in six months, the first question will be what changed — and this page is the only thing that will answer it.

| **Item**                      | **Value as built**           | **Note**                                                  |
|-------------------------------|------------------------------|-----------------------------------------------------------|
| HANA Cloud instance           | vob-hana-dev                 |                                                           |
| HANA Cloud host               | \[HANA-CLOUD-HOST\]          | Port 443                                                  |
| Subaccount subdomain          | \[SUBACCOUNT-SUBDOMAIN\]     |                                                           |
| Data Provisioning Server      | Enabled                      |                                                           |
| Allowed connections           | All IP addresses             | To be narrowed — see section 14                           |
| HANA user for registration    | \[AGENT_ADMIN_USER\]         | AGENT ADMIN, ADAPTER ADMIN, OPERATOR on USERGROUP DEFAULT |
| HANA messaging user           | \[AGENT_MESSAGING_USER\]     | Created by the configuration tool                         |
| Agent version                 | 2.8.4.2.0                    |                                                           |
| Agent installation folder     | C:\usr\sap\dataprovagent     |                                                           |
| Agent name                    | dpagent_jeg_ecc_qas          |                                                           |
| Agent host registered         | \[AGENT-HOST-IP\]            | A laptop on DHCP — will change. See section 14.           |
| Agent listener port           | 5050                         |                                                           |
| Agent administration port     | 5051                         |                                                           |
| Windows service logon account | Local administrator          | Domain account failed with 1068                           |
| Certificate imported          | Zscaler root, alias corproot | Into ssl\cacerts, backed up first                         |
| Adapter registered            | ABAPAdapter                  |                                                           |
| ECC QAS application server    | \[QAS-APP-SERVER\]           | Ports 3201 and 3301 confirmed reachable                   |
| ECC QAS instance number       | 01                           |                                                           |
| ECC QAS client                | 300                          |                                                           |
| ECC technical user            | \[ECC_TECH_USER\]            | User type System                                          |
| Remote source name            | ECC_QAS                      |                                                           |
| Streaming Read                | Off                          | Gateway fields all empty                                  |
| Dictionary built              | No                           | Not needed for current use                                |
| Test table and result         | **T024 — rows returned**     | MANDT 300 confirmed, purchasing groups returned           |

## 13.1 Worth doing once it works

- Take a screenshot of the SYS.M_AGENTS query result showing the agent connected.

- Take a screenshot of the remote source configuration screen.

- Note the date the ECC technical user password was set, and whether it expires.

- Store this document and those screenshots together somewhere your team can find them.

# 14. Still outstanding

The connection works and is proven. These are the things that were deliberately left, and what each one costs if it is left permanently.

| **Item**                                           | **Why it was left**                                | **What it costs if left**                                                                                                                      | **Who**       |
|----------------------------------------------------|----------------------------------------------------|------------------------------------------------------------------------------------------------------------------------------------------------|---------------|
| **The agent is on a laptop**                       | Fastest way to prove the connection                | The agent stops working whenever the laptop gets a different address. Not suitable for anything shared or permanent.                           | You and Basis |
| **Allowed connections set to all IP addresses**    | The outbound address was not known at the time     | The database accepts connection attempts from anywhere on the internet. Credentials are still required, but this is wider than it needs to be. | You           |
| **Certificate imported per machine**               | Faster than raising a request                      | Every future agent on every future server hits the same wall. Ask IT security to add \*.hanacloud.ondemand.com to the inspection bypass list.  | IT security   |
| **Streaming Read off**                             | Not needed, and the gateway setup was not in place | Large table reads buffer in the agent memory. Real-time replication is not possible until this is configured.                                  | You and Basis |
| **\[ECC_TECH_USER\] authorisations not minimised** | Testing                                            | A broadly authorised technical user in QAS. Narrow it with an ST01 trace — section 5.2.                                                        | Basis         |
| **TST system has the same streaming fault**        | Diagnosed here, not yet applied there              | The TST browse will keep returning blank rows until Streaming Read is switched off on that remote source too.                                  | You           |
| **Passwords set during the build**                 | Shared during setup                                | Rotate DBADMIN, \[AGENT_ADMIN_USER\] and the messaging user once third-party work is complete.                                                 | You           |

## 14.1 If you only do one of them

**Move the agent off the laptop. Everything else on that list degrades something. That one stops working on its own, at a moment you will not choose, with an error that will not explain itself.**
