---
id: PB-001
titel: Replication-Agent blockiert, pausiert oder deaktiviert
status: bestätigt
ursache: bestätigt
umgebung: alle
kategorie: Umgebung
muster:
  - Replication-Agents mit Problemen
  - Kein aktivierter Publish-Agent
  - blockiert|pausiert, \d+ Einträge
bestaetigt: 09.12.2026
zuletzt_gesehen: 30.11.2026
---

# PB-001 Replication-Agent blockiert, pausiert oder deaktiviert

## Beobachtung
Smoketest "Replication-Agents sind eingerichtet und nicht blockiert" (SMOKE-10) ist rot. Folgetests, die auf Publish warten, scheitern mit: REP-1, COMP-AUTH-1 (FAQ bis Publish), NAV-2. Der Author zeigt "Veröffentlicht" schon beim Einreihen, die Zustellung kommt nicht an.

## Ursache
Bisher drei verschiedene Ursachen, alle in der Konfiguration der Umgebung und nicht in der Website:
- DEV 10. bis 16.11.2026: Publish antwortete mit HTTP 401, das Agent-Passwort war veraltet (inzwischen behoben).
- TEST 24.11.2026: `publish_aem-publish1-test` und `flush_aem-publish1-dispatcher-test` blockiert, Verbindung abgelehnt. Laut Auskunft aus dem Betrieb wird auf TEST-Publish der Produktionsinhalt eingespielt. Die Adresse im Agent war falsch, behoben am 27.11.2026 um 10:30.
- DEV 30.11.2026 nach dem Upgrade: `publish_aem-publish1-dev` hatte `enabled=false`. Seit 01.12.2026 12:42 wieder aktiv, Warteschlange frei (geprüft 04.12.2026).

## Umgang
Agent-Status und Warteschlange lesend prüfen (`/etc/replication/agents.author`, `…/jcr:content.queue.json`): aktiviert, blockiert, Fehlermeldung im Agent-Log. Nicht selbst ändern (Konfiguration von Fraunhofer, außerhalb der Spielwiesen), sondern im Betrieb der Umgebung melden (Defect-Ticket). REP-1, COMP-AUTH-1 und NAV-2 sind erst nach der Korrektur aussagekräftig. Wartende Einträge stammen aus unseren Testläufen und werden nach der Behebung nachgeholt.

## Beleg
`docs/TESTFAELLE.md` (SMOKE-10), `docs/DEV-nach-upgrade-20261130.md`, `AGENTS.md` (TEST-Replication).
