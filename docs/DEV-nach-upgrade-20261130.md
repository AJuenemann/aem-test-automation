# DEV nach dem Upgrade: erster Gesamtlauf (30.11.2026)
## Stand
- DEV-Author: AEM 6.5.3.LTS, Java 21.0.13.1, Oak 2.4.0 (Anzeige laut Nutzer). `status-productinfo.json` nennt `6.5.3.LTS`.
  Vorher 6.5.25.0. Die LTS-Zählung beginnt neu (siehe AGENTS.md), die Nummer ist nicht „höher".
- TEST: unverändert 6.5.25.0 (08:31).
- Ob DEV-Publish ebenfalls aktualisiert wurde, ist nicht geprüft (Version dort ohne Anmeldung nicht lesbar).
- Vergleich gegen Tag `vorher-stand-dev-20261126`. Nichts neu erzeugt (`--update-snapshots=none`), `git status`
  nach dem Lauf: nur `playwright.config.ts` geändert.
## Lauf
CLI, 08:33–09:06, `SMOKE_GATE=0`, DEV. Ergebnis: **272 grün, 55 übersprungen, 26 rot, 1 instabil.**
Parallel lief ab 08:49 ein Cockpit-Lauf auf DEV (82 von 84 grün). Beide Läufe belasten DEV gemeinsam, deshalb wurde
der instabile Test einzeln wiederholt (siehe unten). Übersprungen: Capture-Läufe, Referenz-Erfassungen, LDAP und
SEARCH-1 (nur TEST).
## Grün (Auswahl)
- Smoketest 12 von 13 (Oberflächen, Editor, Publish, Fehlerseite, Tags, Samples, alle OSGi-Bundles aktiv).
- Alle 43 Komponenten-Dialoge (die 16 neuen vom 27.11. gegen die TEST-Referenz).
- Bildvergleiche der 25 älteren Komponentenseiten, VIS-1, Fehlerseiten, REAL-1..9, Navigation, Hreflang, Bilder,
  RSS, Event und Messe, Social Media Wall, Kurs- und Downloadsuche, Sprachwahl, Tags/Filterseite.
- Seiten-CRUD, Kopieren, Verschieben, Eigenschaften, Asset-Upload, ACL-Tool, Asset-Finder, Download-Feld.
- OVL-6 (Baum wiederherstellen): beide Tests grün. Der Test ist zeitabhängig (Kapitel 12, Nr. 16), das Ergebnis
  zeigt noch nicht, ob der Skriptfehler in AEM behoben ist.
## Rot
| Ursache | Tests | Bewertung |
|---|---|---|
| Publish-Agent `publish_aem-publish1-dev` ist **deaktiviert** (`enabled=false`, Adresse unverändert) | SMOKE-10 (Replication-Agents), REP-1, COMP-AUTH-1 (FAQ bis Publish), NAV-2 | **Befund.** Veröffentlichungen kommen nicht auf Publish an. Mit JET klären (nach dem Upgrade wieder aktivieren?). Nicht selbst geändert. |
| Firefox startet aus Kiro nicht | 11 Tests im Projekt `firefox` | Umgebung, kein Befund. Projekt läuft jetzt nur noch auf Wunsch (`FIREFOX=1` oder `--project=firefox`). |
| Neue Bildvergleiche ohne DEV-Baseline | 10 (Text mit Inline-Bildern bis Formular: Texteingabe) | Erwartet, DEV war beim Erfassen im Upgrade. Nicht neu erzeugen. Abweichungen gegen TEST einordnen. |
| Newsroom | 1 (instabil) | Im Gesamtlauf 3.833 px statt 3.800 px hoch, einzeln 4 von 4 grün. Durch den parallelen Lauf erklärt. |
## Offen
- Publish-Agent auf DEV (JET).
- Publish-abhängige Tests sind erst nach der Korrektur aussagekräftig (COMP-AUTH-1, NAV-2, REP-1).
- Ob DEV-Publish auf dieselbe Version aktualisiert wurde.
