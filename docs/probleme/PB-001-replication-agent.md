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

## Was ist das?
Seiten, die im Author veröffentlicht werden, erreichen die Publish-Instanz nicht. Der Author zeigt sie trotzdem als veröffentlicht an. Der Smoketest zu den Replication-Agents ist rot.

## Warum?
Die Verbindung zwischen Author und Publish ist gestört, blockiert oder abgeschaltet. Bisher gab es drei Ursachen: ein veraltetes Zugangspasswort, eine falsche Adresse und einen nach dem Upgrade deaktivierten Agent. Alle liegen in der Konfiguration der Umgebung, nicht in der Website.

## Umgang
- Status und Warteschlange der Replication-Agents lesend prüfen (der Smoketest SMOKE-10 nennt Agent, Zahl der Einträge und ältesten Eintrag).
- Nicht selbst ändern: Die Konfiguration liegt außerhalb der Spielwiesen. Im Betrieb der Umgebung melden (Defect-Ticket).
- Tests, die auf Publish warten (REP-1, COMP-AUTH-1, NAV-2), erst nach der Korrektur bewerten.
- Wartende Einträge stammen aus unseren Testläufen und werden nach der Behebung nachgeholt.

## Beobachtung
Smoketest "Replication-Agents sind eingerichtet und nicht blockiert" (SMOKE-10) ist rot. Folgetests, die auf Publish warten, scheitern mit: REP-1, COMP-AUTH-1 (FAQ bis Publish), NAV-2. Der Author zeigt "Veröffentlicht" schon beim Einreihen, die Zustellung kommt nicht an.

## Ursache
Bisher drei verschiedene Ursachen, alle in der Konfiguration der Umgebung und nicht in der Website:
- DEV 10. bis 16.11.2026: Publish antwortete mit HTTP 401, das Agent-Passwort war veraltet (inzwischen behoben).
- TEST 24.11.2026: `publish_aem-publish1-test` und `flush_aem-publish1-dispatcher-test` blockiert, Verbindung abgelehnt. Laut Auskunft aus dem Betrieb wird auf TEST-Publish der Produktionsinhalt eingespielt. Die Adresse im Agent war falsch, behoben am 27.11.2026 um 10:30.
- DEV 30.11.2026 nach dem Upgrade: `publish_aem-publish1-dev` hatte `enabled=false`. Seit 01.12.2026 12:42 wieder aktiv, Warteschlange frei (geprüft 04.12.2026).

## Beleg
`docs/TESTFAELLE.md` (SMOKE-10), `docs/DEV-nach-upgrade-20261130.md`, `AGENTS.md` (TEST-Replication).
