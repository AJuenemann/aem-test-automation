---
id: PB-009
titel: Enterprise Search auf DEV hängt und liefert 504
status: bestätigt
ursache: bestätigt
umgebung: dev
kategorie: Umgebung
muster:
  - enterprisesearch
bestaetigt: 09.12.2026
zuletzt_gesehen: 25.11.2026
---

# PB-009 Enterprise Search auf DEV hängt und liefert 504

## Was ist das?
Die globale Suche antwortet auf DEV nicht: Nach über zwei Minuten kommt ein Zeitfehler (504). Auf TEST antwortet sie in unter einer Sekunde.

## Warum?
Die Enterprise Search ist auf DEV nicht eingerichtet.

## Umgang
- Kein Befund der Migration.
- Die globale Suche wird nur auf TEST geprüft (SEARCH-1, Tag @env:test).
- Ein Timeout der Suche auf DEV nicht als Fehler werten.

## Beobachtung
Auf DEV-Publish und DEV-Author hängen `POST /bin/wcm/enterprisesearch/query` und `GET /bin/wcm/enterprisesearch/suggest`: Die Verbindung steht in 0,13 s, danach kommt 136 s nichts, dann antwortet `query` mit 504 Gateway Timeout und `suggest` mit 200. Auf TEST antworten beide in unter 1 s.

## Ursache
Laut Auskunft aus dem Betrieb (25.11.2026) ist die Enterprise Search auf DEV nicht eingerichtet.

## Beleg
`AGENTS.md` (Aufgabe 4), `docs/TESTFAELLE.md` (SEARCH-1).
