---
id: PB-006
titel: Samples-Inhalte fehlen auf Author oder Publish
status: bestätigt
ursache: bestätigt
umgebung: alle
kategorie: Umgebung
muster:
  - Samples-Inhalte fehlen auf dem Author
  - Samples nicht veröffentlicht
bestaetigt: 09.12.2026
zuletzt_gesehen: 27.11.2026
---

# PB-006 Samples-Inhalte fehlen auf Author oder Publish

## Beobachtung
Smoketest "Samples-Inhalte liegen auf Author und Publish" (SMOKE-12) ist rot. Ohne die Samples scheitern Dialog-, Overlay- und Bildvergleichstests der Komponenten später mit schwer lesbaren Fehlern.

## Ursache
Der eingespielte Inhalt enthält die Samples nicht oder sie sind nicht veröffentlicht. Beobachtet: DEV 23.11.2026 (Author da, Publish nicht veröffentlicht), TEST 24.11.2026 (Author und Publish 404), TEST 27.11.2026 (Publish 404, danach veröffentlicht).

## Umgang
Samples-Paket einspielen lassen (Betrieb) oder nach Freigabe veröffentlichen. Ablauf und Freigaben stehen in den Dateien unter Beleg. Danach DEV und TEST ohne Schreiben vergleichen.

## Beleg
`docs/DEV-samples-veroeffentlicht-20261124.md`, `docs/TEST-samples-veroeffentlicht-20261127.md`, `docs/TESTFAELLE.md` (SMOKE-12).
