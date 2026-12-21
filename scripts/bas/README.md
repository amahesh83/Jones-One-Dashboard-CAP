# BAS shortcuts

Numbered scripts for deploying and debugging `jod-dev` from SAP Business Application Studio. Start with
`bash scripts/bas/menu.sh`. Full guide: `docs/runbooks/bas-shortcuts.md`.

No script holds, reads or prints a password, passcode or token. Every script that changes `jod-dev` refuses any
space other than `jod-dev` and asks you to type `yes`. `deploy/test.mtaext` is only read, never written.
Each script's menu text is its `# JOD-MENU:` line, which `03-install-run-task-menu.sh` turns into Terminal > Run Task entries.
