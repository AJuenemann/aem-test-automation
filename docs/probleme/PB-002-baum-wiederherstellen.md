---
id: PB-002
titel: Baum wiederherstellen (OVL-6): JS-Fehler in AEM, Test zeitabhängig
status: bestätigt
ursache: bestätigt
umgebung: alle
kategorie: Produktbefund
tests:
  - Unterseite wird zum Zeitpunkt davor wiederhergestellt
bestaetigt: 09.12.2026
zuletzt_gesehen: 30.11.2026
---

# PB-002 Baum wiederherstellen (OVL-6): JS-Fehler in AEM, Test zeitabhängig

## Beobachtung
Der Test OVL-6 "Gelöschte Unterseite wird zum Zeitpunkt davor wiederhergestellt" ist wechselnd grün und rot (26.11.2026 auf DEV zum Beispiel 1 von 3 rot). Mit Warten auf die fertige Vorschau war er auf DEV 4 von 4 und auf TEST 1 von 1 rot.

## Ursache
AEM-Produktcode, nicht Fraunhofer-Code: Beim Öffnen des Formulars wirft `restoretree.min.js` (`restoreTreeWizard.fetchVersionsInfo`) den Fehler `Cannot read properties of null (reading 'addEventListener')`. Danach bleibt die Ladeschicht (`foundation-ui-mask`) liegen, "Wiederherstellen" ist gesperrt. Die Anfragen an `/bin/wcm/versiontree.json` antworten in unter 0,1 s mit 200. Grün wird der Test nur, wenn er klickt, bevor die Vorschau fertig geladen ist.

## Umgang
Kein Befund der Migration: Das Verhalten bestand vor dem Upgrade (AEM 6.5.25.0) auf DEV und TEST. Gleiches Verhalten nach dem Upgrade ist keine Regression. Funktioniert es danach, ist das eine Verbesserung. Der Test wurde bewusst nicht angepasst, um den Befund nicht zu verdecken. Im Betrieb klären (Testplan Kapitel 12, Nr. 16). Am 30.11.2026 waren auf DEV nach dem Upgrade beide OVL-6-Tests grün, das beweist noch nicht, dass der Skriptfehler behoben ist.

## Beleg
`docs/TESTFAELLE.md` (OVL-6, Befund 26.11.2026), `docs/DEV-nach-upgrade-20261130.md`.
