# SAP access playbook — WebGUI first, GUI Scripting second

**Status:** copied from the reference repository (owner direction 2026-11-17, plus the
findings from the first measured session on QAS client 300 the same day). Read this **before**
touching SAP, so no session repeats the discovery work.

**Scope:** TST client 300, QAS client 300, DEV client 300. Never PRD, never a write.
The owner logs in personally and says so; no agent ever types, stores or requests SAP
credentials.

---

## 1. Which route to use

| Route | Use it for | Notes |
|---|---|---|
| **WebGUI in the agent's own browser** — *preferred* | looking at a screen, checking a value, small verification, anything a person would click through | the owner's stated preference |
| **GUI Scripting** (VBScript, 32-bit) | repeatable checks, field/domain verification, reading a small ALV grid | fastest, but see the restart rule |
| Desktop / computer use | **not used** | dropped 2026-11-17: no advantage over the two above on SAP |

## 2. Hard limits — every route, every time

1. **Bound every read.** A selection first (`MANDT`, company codes, year/date range), then a
   row cap. In SE16N set *Maximum no. of hits* to **500 at most; 200 for routine checks**.
2. **Never pull a full table.** No looping over an unbounded result set. No 100k-row read
   through a screen — that is the extract report's job (A8), as a background job.
3. **Display and reporting only.** No postings, master data, customizing or transports.
4. **Aggregates in the repo.** Never copy SAP data into the repository, logs, PR text,
   fixtures or screenshots. Evidence is row counts and totals.
5. **Stop on anything unexpected** — a popup, a warning, an authorisation message. Report it
   rather than clicking through.

## 3. WebGUI recipe (measured 2026-11-17)

URL in use: `http://sap-hana-qas.jonesgroup.local:8001/sap/bc/gui/sap/its/webgui?sap-client=300`

- **The accessibility snapshot is empty.** `snapshot` returns generic nodes only. There are no
  usable element refs — drive the DOM and send **trusted** keystrokes instead.
- **Command field:** `#ToolbarOkCode`. Setting `.value` with the native setter *does* work here;
  then `Enter` submits. `/nse16n` opens the transaction.
- **Screen fields need trusted keystrokes.** Setting `.value` + `input`/`change` events is
  ignored — SAP keeps its own model in the element's `lsdata`. Identify the field by its ABAP
  SID inside `lsdata` (e.g. `ctxtGD-TAB` is the SE16N table field), focus it, then type with
  real key presses (`T`,`0`,`0`,`1`) and press `Enter`. This is the single most important
  trick on this front end.
- **Executing:** `Enter` submits; `F8` runs (execute). Both must be trusted presses.
- **The result grid is not an HTML table.** The row-selector column is a `<table>`, the data
  cells are not, and the grid has its own internal scrollbar, so page-scroll and DOM table
  scraping both fail. For more than a few rows use **SE16N's spreadsheet export** and read the
  downloaded file; do not scrape screens.
- **The endpoint is HTTP, not HTTPS.** SAP warns that the password crosses the network in
  clear. Use an HTTPS listener if one exists.

## 4. GUI Scripting recipe (works; measured 39.7 s)

**Bit width:** scripting COM is 32-bit only. Anything 64-bit fails with
`Class not registered`. Use `%WINDIR%\SysWOW64\WindowsPowerShell\v1.0\powershell.exe`, or
`cscript` (which is 32-bit and is what worked).

**Attaching — the critical detail:**

```vbscript
Set Sap = GetObject("SAPGUI")          ' ROT name lookup — this works
Set app = Sap.GetScriptingEngine
Set sess = app.Connections.ElementAt(0).Sessions.ElementAt(0)
```

PowerShell's `Marshal.GetActiveObject("SAPGUI")` fails with `MK_E_UNAVAILABLE` because there
is no `SAPGUI` **ProgID** registered on this machine; VBScript's `GetObject` resolves the name
through the Running Object Table and succeeds in ~0.1 s. Do not debug ProgIDs again.

**Enabling it, once per front end:**

1. SAP GUI → Options → Accessibility & Scripting → Scripting → **Enable scripting**, both
   notification boxes off. (Writes `HKCU\Software\SAP\SAPGUI Front\SAP Frontend Server\Security\UserScripting = 1`.)
2. **Fully exit SAP GUI** and start it again — the setting is read at application start, not at
   logon. Logging off and on inside the same process is not enough.
3. Server side: `sapgui/user_scripting` must be **TRUE** in the current profile (`RZ11`). On QAS
   it is TRUE by dynamic switching even though the instance profile says FALSE — check the
   **Current Value**, not the profile rows.

**SE16N by script:**

```vbscript
sess.findById("wnd[0]/tbar[0]/okcd").text = "/nse16n"
sess.findById("wnd[0]").sendVKey 0                 ' Enter
sess.findById("wnd[0]/usr/ctxtGD-TAB").text = "T001"
sess.findById("wnd[0]").sendVKey 0                 ' Enter
sess.findById("wnd[0]").sendVKey 8                 ' F8 execute
Set grid = sess.findById("wnd[0]/usr/cntlRESULT_LIST/shellcont/shell")
```

The SE16N result grid on this release is **`cntlRESULT_LIST`**, not the often-quoted
`cntlGRID1`. Read it with `grid.RowCount`, `grid.ColumnOrder`, `grid.GetCellValue(r, col)`.

**Measured timings (T001, 25 rows × 78 columns):**

| Step | Cumulative |
|---|---|
| attach + session | 0.8 s |
| open SE16N | 2.3 s |
| enter T001 | 4.9 s |
| F8 execute (server work) | 11.4 s |
| read the grid | 12.0 s |
| **total** | **39.7 s** |

Roughly 35 s of that is SAP round-trip, not script overhead. **This is why bulk reads never go
through a screen:** 25 rows took ~12 s to read; 100k rows would take hours.

**Encoding:** screen reads come back lossy for non-ASCII (`Zürich` → `Z?rich`). Never use a
screen read as the source of record for names, addresses or VAT IDs.

## 5. Known values that save time

- QAS 300 company codes: **25** in `T001` (AE01, BE01, BH01, BH02, CH01, DE01, DK01, ES01,
  FI02, GB01, IE01–IE08, IE10, NL01, NO01, PT01, QA01, SA01, SE01). This independently matches
  the A7 pilot's 25 company codes.
- `T001` carries 78 columns; `KTOPL = YIKR`, `PERIV = K4`, `KOKFI = 2` for every company code.
- **Which table and field names exist on TST:** the owner runs `scripts\25-Check-SAP-Fields.bat` (dictionary only, DD02L/DD03L, value-free report to paste back); agents never run it.

## 6. If something fails

| Symptom | Cause | Fix |
|---|---|---|
| `MK_E_UNAVAILABLE` on attach | no scripting object — switch off, or GUI not restarted | enable in Options, **restart SAP GUI fully**, log on |
| `Class not registered` | 64-bit process | run 32-bit: `cscript` or SysWOW64 PowerShell |
| `control could not be found by id` | wrong control name for this release | dump the screen tree and read the real id (`cntlRESULT_LIST`, not `cntlGRID1`) |
| WebGUI field stays empty | DOM value-set ignored | trusted keystrokes into the field matched by `lsdata` SID |
| Empty page snapshot | WebGUI exposes no a11y tree | work through the DOM + screenshots |
