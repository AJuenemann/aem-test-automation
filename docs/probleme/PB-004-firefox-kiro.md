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

## Beobachtung
Tests im Projekt `firefox` (FF-1, FF-2 und die Firefox-Baselines) sind rot, wenn der Lauf aus Kiros Terminal oder aus einem Cockpit gestartet wird, das in Kiros Terminal läuft. Am 30.11.2026 waren es 11 Tests im ersten Gesamtlauf.

## Ursache
Umgebungsproblem, kein Fehler der Website: Firefox findet unter Kiro kein Profilverzeichnis.

## Umgang
Firefox-Läufe nur auf Wunsch starten (`FIREFOX=1` oder `--project=firefox`). Agenten starten sie über eine `.command`-Datei mit `open -a Terminal`, die Baselines für TEST (45 Stück) entstanden so in Terminal.app. DEV hat keine Firefox-Baselines.

## Beleg
`AGENTS.md` (Aufgabe 2, MAN-03), `docs/TESTFAELLE.md` (Stand 27.11.2026), `docs/DEV-nach-upgrade-20261130.md`.
