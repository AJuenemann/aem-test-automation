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

## Was ist das?
Der Test "Gelöschte Unterseite wird zum Zeitpunkt davor wiederhergestellt" (OVL-6) ist mal grün und mal rot. Beim Öffnen von "Baum wiederherstellen" bleibt der Dialog stecken.

## Warum?
Ein Skriptfehler in AEM selbst (nicht im Fraunhofer-Code) blockiert den Dialog. Er trat schon vor dem Upgrade auf, und ob der Test grün wird, hängt vom Zeitpunkt des Klicks ab.

## Umgang
- Kein Befund der Migration: Das Verhalten bestand schon vor dem Upgrade.
- Den Test nicht anpassen, damit der Befund sichtbar bleibt.
- Im Betrieb klären (Testplan Kapitel 12, Nr. 16).
- Funktioniert es nach dem Upgrade dauerhaft, ist das eine Verbesserung. Ein grüner Lauf am 30.11.2026 beweist noch nicht, dass der Fehler behoben ist.

## Beobachtung
Der Test OVL-6 "Gelöschte Unterseite wird zum Zeitpunkt davor wiederhergestellt" ist wechselnd grün und rot (26.11.2026 auf DEV zum Beispiel 1 von 3 rot). Mit Warten auf die fertige Vorschau war er auf DEV 4 von 4 und auf TEST 1 von 1 rot.

## Ursache
AEM-Produktcode, nicht Fraunhofer-Code: Beim Öffnen des Formulars wirft `restoretree.min.js` (`restoreTreeWizard.fetchVersionsInfo`) den Fehler `Cannot read properties of null (reading 'addEventListener')`. Danach bleibt die Ladeschicht (`foundation-ui-mask`) liegen, "Wiederherstellen" ist gesperrt. Die Anfragen an `/bin/wcm/versiontree.json` antworten in unter 0,1 s mit 200. Grün wird der Test nur, wenn er klickt, bevor die Vorschau fertig geladen ist.

## Beleg
`docs/TESTFAELLE.md` (OVL-6, Befund 26.11.2026), `docs/DEV-nach-upgrade-20261130.md`.
