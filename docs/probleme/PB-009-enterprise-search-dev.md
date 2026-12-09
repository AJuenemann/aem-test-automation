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

## Beobachtung
Auf DEV-Publish und DEV-Author hängen `POST /bin/wcm/enterprisesearch/query` und `GET /bin/wcm/enterprisesearch/suggest`: Die Verbindung steht in 0,13 s, danach kommt 136 s nichts, dann antwortet `query` mit 504 Gateway Timeout und `suggest` mit 200. Auf TEST antworten beide in unter 1 s.

## Ursache
Laut Auskunft aus dem Betrieb (25.11.2026) ist die Enterprise Search auf DEV nicht eingerichtet.

## Umgang
Die globale Suche wird auf DEV nicht geprüft: SEARCH-1 ("Globale Suche: Trefferzahl und Spitzentreffer wie vorher") läuft nur auf TEST (Tag `@env:test`). Ein Timeout der Suche auf DEV ist kein Befund der Migration.

## Beleg
`AGENTS.md` (Aufgabe 4), `docs/TESTFAELLE.md` (SEARCH-1).
