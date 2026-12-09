---
id: PB-010
titel: Newsroom: Reihenfolge der Pressemitteilungen weicht ab (Rauschen)
status: bestätigt
ursache: bestätigt
umgebung: alle
kategorie: Rauschen
tests:
  - Newsroom
bestaetigt: 09.12.2026
zuletzt_gesehen: 30.11.2026
---

# PB-010 Newsroom: Reihenfolge der Pressemitteilungen weicht ab (Rauschen)

## Beobachtung
Der Bildvergleich "Newsroom" weicht ab oder ist instabil. Im Gesamtlauf auf DEV am 30.11.2026 war die Seite 3.833 px statt 3.800 px hoch, einzeln lief er 4 von 4 grün. Beim Vergleich von DEV gegen die TEST-Baselines (`BASELINE_FROM=test`) weicht nur Newsroom ab.

## Ursache
Nur die Liste der Pressemitteilungen (Auswahl und Reihenfolge nach Veröffentlichungsdatum) ist auf DEV und TEST verschieden. Kopf, Navigation, Filter und Fußzeile sind gleich. Bei parallelen Läufen auf derselben Umgebung kommt die Höhenabweichung durch die Last.

## Umgang
Kein Befund, solange nur die Liste abweicht. Newsroom ist nur beim Vergleich derselben Umgebung vor und nach dem Upgrade aussagekräftig. Die DEV-Baseline bleibt. Läufe nicht parallel auf derselben Umgebung starten, bei Verdacht einzeln wiederholen.

## Beleg
`docs/TESTFAELLE.md` (Newsroom beim Vergleich mit Baselines einer anderen Umgebung), `docs/DEV-nach-upgrade-20261130.md`.
