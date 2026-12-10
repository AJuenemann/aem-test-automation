---
id: PB-004
titel: Firefox startet nicht aus Kiro: "Could not find profile folder"
status: bestätigt
ursache: bestätigt
umgebung: alle
kategorie: Umgebung
muster:
  - Could not find profile folder
bestaetigt: 09.12.2026
zuletzt_gesehen: 30.11.2026
---

# PB-004 Firefox startet nicht aus Kiro: "Could not find profile folder"

## Was ist das?
Die Firefox-Tests (FF-1, FF-2 und die Firefox-Bildvergleiche) schlagen mit der Meldung "Could not find profile folder" fehl.

## Warum?
Firefox findet keinen Profilordner, wenn der Lauf aus Kiro heraus gestartet wird. Das ist ein Problem der Umgebung auf dem Rechner, nicht der Website.

## Umgang
- Firefox-Läufe nur bei Bedarf starten (FIREFOX=1 oder --project=firefox).
- Das Cockpit selbst aus Terminal.app starten (npm run cockpit), nicht aus dem Terminal von Kiro.
- Agenten starten Firefox-Läufe über eine .command-Datei mit open -a Terminal.
- DEV hat seit 10.12.2026 Firefox-Baselines (Nach-Stand); vorher waren Firefox-Läufe dort immer rot (PB-003).
- Der Testlotse startet Firefox-Läufe selbst (`start_run` mit `browser: firefox`, immer als eigener Lauf). Das Cockpit muss dafür aus Terminal.app laufen; der Testlotse weist nicht darauf hin.

## Beobachtung
Tests im Projekt `firefox` (FF-1, FF-2 und die Firefox-Baselines) sind rot, wenn der Lauf aus Kiros Terminal oder aus einem Cockpit gestartet wird, das in Kiros Terminal läuft. Am 30.11.2026 waren es 11 Tests im ersten Gesamtlauf.

## Ursache
Umgebungsproblem, kein Fehler der Website: Firefox findet unter Kiro kein Profilverzeichnis.

## Beleg
`AGENTS.md` (Aufgabe 2, MAN-03), `docs/TESTFAELLE.md` (Stand 27.11.2026), `docs/DEV-nach-upgrade-20261130.md`.
