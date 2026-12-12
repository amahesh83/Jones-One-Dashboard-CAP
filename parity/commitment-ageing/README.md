# Commitment ageing parity

The made-up PO ledger and controls are reused from the CAP open-commitment scenario. The expected groups apply the reference `datastore.ageing.open_ageing` rules at business date 2026-02-15 in `Europe/London`: open commitment per line, whole days from PO date, negative return signs, separate document/local basis and currencies, and 0-30 / 31-60 / 61-90 / 91+ buckets. Line samples also assert signed return values and carry both currency identities when document and local currencies differ. The reference uses the same settings from `config/ageing-settings.json` at pinned commit `0446c8235969bc92adc828580976dcfe87aaba07`.

The test also checks older than 730-day and future dated open rows are counted outside the window, the line list truncates at its configured cap without trimming aggregate groups, and bucket edges are inclusive. No SAP data is used.
