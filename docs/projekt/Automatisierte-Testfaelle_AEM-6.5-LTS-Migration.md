# Automatisierte Testfälle: Migration der Fraunhofer-Website auf AEM 6.5 LTS

|                          |                                                                                             |
| ------------------------ | ------------------------------------------------------------------------------------------- |
| **Projekt**              | Migration der Fraunhofer-Website auf AEM 6.5 LTS (Anforderung: FHGWCMS-2415 / FHGWCMS-2416) |
| **Dokument**             | Automatisierte Testfälle, Version 0.2: Testfälle und ihr Stand                              |
| **Stand**                | 07.12.2026                                                                                  |
| **Erstellt von**         | Andreas Jünemann (Testmanagement, eggs)                                                     |
| **Zugehöriges Dokument** | Testplan                                                                                    |

---

## Überblick

Automatisiert sind 139 Testfälle, dazu Stichproben in Firefox. Zusätzlich gibt es technische Selbsttests der Testwerkzeuge, die fachlich nicht relevant sind.

- **TEST** läuft noch auf dem Stand vor dem Upgrade. Alle Tests sind dort grün, bis auf „Baum wiederherstellen“ (Testplan, Kapitel 12, Nr. 16).
- **DEV** ist auf AEM 6.5 LTS aktualisiert und wird gegen seinen Stand vor dem Upgrade verglichen. Der wichtigste Befund: Auf mehreren Seiten laden Bilder nicht. Davon betroffen sind die Darstellung einiger Komponenten, die Bilder in drei Fenstergrößen, die Startseite und die Presseseite. Die Meldung liegt beim Tech Lead.

**Grundlage:** TEST zuletzt vollständig am 27.11.2026, die Bildvergleiche erneut am 03.12.2026. DEV: Läufe vom 30.11. bis 04.12.2026, je Test das letzte Ergebnis.

**Legende:** „Grün“ heißt, der Test lief auf der Umgebung zuletzt erfolgreich. „Rot“ nennt kurz den Grund. „Nur TEST“ heißt, der Test ist auf DEV nicht möglich oder es gibt für DEV keinen Vorher-Stand.

## Tests und Stand

| Bereich         | Testfall                                                                                                   | Anzahl | TEST (vor dem Upgrade) | DEV (nach dem Upgrade) |
| --------------- | ---------------------------------------------------------------------------------------------------------- | ------ | ---------------------- | ---------------------- |
| Smoketest       | Anmeldung an AEM funktioniert (läuft vor jedem Testlauf)                                                   | 1      | Grün | Grün |
| Smoketest       | Oberflächen Sites, Assets, Posteingang, Tools und Benutzerverwaltung laden fehlerfrei                      | 5      | Grün | Grün |
| Smoketest       | Seiteneditor öffnet eine echte Seite                                                                       | 1      | Grün | Grün |
| Smoketest       | Publish liefert die Startseite aus                                                                         | 1      | Grün | Grün |
| Smoketest       | Publish zeigt die Fraunhofer-Fehlerseite                                                                   | 1      | Grün | Grün |
| Smoketest       | Alle Systembausteine sind aktiv                                                                            | 1      | Grün | Grün |
| Smoketest       | Veröffentlichung zu Publish ist nicht blockiert                                                            | 1      | Grün | Grün |
| Smoketest       | Tag-Verwaltung ist erreichbar und enthält die Tags der Beispielseiten                                      | 1      | Grün | Grün |
| Smoketest       | Beispielseiten liegen im Redaktionssystem und auf Publish                                                  | 1      | Grün | Grün |
| Basisfunktionen | Seite anlegen, bearbeiten und löschen (zwei Wege)                                                          | 2      | Grün | Grün |
| Basisfunktionen | Seite kopieren                                                                                             | 1      | Grün | Grün |
| Basisfunktionen | Seite verschieben                                                                                          | 1      | Grün | Grün |
| Basisfunktionen | Seite umbenennen                                                                                           | 1      | Grün | Grün |
| Basisfunktionen | Seiteneigenschaften pflegen                                                                                | 1      | Grün | Grün |
| Basisfunktionen | Tag in den Seiteneigenschaften setzen                                                                      | 1      | Grün | Grün |
| Basisfunktionen | Komponente einfügen und entfernen                                                                          | 1      | Grün | Grün |
| Basisfunktionen | Version erstellen und wiederherstellen                                                                     | 1      | Grün | Grün |
| Basisfunktionen | Seite veröffentlichen und zurücknehmen, mit Prüfung auf Publish                                            | 1      | Grün | Grün |
| Basisfunktionen | Bild hochladen und verarbeiten lassen                                                                      | 1      | Grün | Grün |
| Basisfunktionen | Bild in einer Seite verwenden, Anzahl der Verweise prüfen, über die Suche finden                           | 1      | Grün | Grün |
| Komponenten     | Dialoge von 43 Komponenten (Liste unten)                                                                   | 43     | Grün | Grün, 16 davon nur TEST |
| Komponenten     | FAQ mit Textblock befüllen, Inhalt im Editor und auf Publish                                               | 1      | Grün | Grün |
| Komponenten     | Darstellung auf Publish wie vorher (35 Komponentenseiten und eine Testseite)                               | 36     | Grün | Rot: Teaser, Messe, Slider klein (Bilder laden nicht). 10 Seiten nur TEST |
| Integration     | ACL-Tool ist erreichbar und aktiv                                                                          | 2      | Grün | Grün |
| Integration     | Visitenkartenimport funktioniert                                                                           | 1      | Grün | Nur TEST |
| Integration     | Importierte Visitenkarte im Asset-Finder finden, in eine Seite einsetzen, Daten prüfen                     | 1      | Grün | Nur TEST |
| Regression      | Asset-Suchen „Visitenkarten“ und „Externe Links“                                                           | 2      | Grün | Grün |
| Regression      | Download-Dialog: Datei per Ziehen und Ablegen setzen und ersetzen                                          | 1      | Grün | Grün |
| Regression      | „Baum wiederherstellen“ erreichbar                                                                         | 1      | Grün | Grün |
| Regression      | „Baum wiederherstellen“ stellt eine gelöschte Unterseite wieder her                                        | 1      | Nur zeitabhängig grün (Testplan, Kapitel 12, Nr. 16) | Nur zeitabhängig grün |
| Regression      | Fehlerseite (404) sieht aus wie vorher                                                                     | 1      | Grün | Grün |
| Regression      | Sprachwahl Deutsch und Englisch öffnet die passende Gegenseite                                             | 2      | Grün | Grün |
| Regression      | Sprachverweise zwischen den Sprachfassungen stimmen                                                        | 1      | Grün | Grün |
| Regression      | Filterseite liefert Treffer über Tags                                                                      | 1      | Grün | Grün |
| Regression      | Navigation: Links der Menüs wie vorher und erreichbar                                                      | 1      | Grün | Grün |
| Regression      | Navigation: geänderter Navigationstitel erscheint auf Publish                                              | 1      | Grün | Grün |
| Regression      | Sprachverweise: 12 weitere Seitenpaare verweisen gegenseitig aufeinander                                   | 1      | Grün | Grün |
| Regression      | Bilder laden in drei Fenstergrößen, scharf und unverändert                                                 | 1      | Grün | Rot: Bilder laden nicht |
| Regression      | Fehlerseiten zeigen auf Deutsch und Englisch das Fraunhofer-Design                                         | 1      | Grün | Grün |
| Regression      | RSS-Feeds: Aufbau und Einträge wie vorher                                                                  | 1      | Grün | Grün |
| Regression      | Event und Messe: Listen und Detailseite wie vorher                                                         | 1      | Grün | Grün |
| Regression      | Globale Suche: Trefferzahl, Spitzentreffer und Wartezeit wie vorher (12 Suchfälle, davon 6 mit Filter)     | 1      | Grün | Nur TEST |
| Regression      | Optik echter Seiten: Startseite, Institute, Presse, Artikel mit Bildern, Inhaltsseite, Seite mit Formular, Messen-Liste, Messe- und Veranstaltungs-Detailseite wie vorher | 9 | Grün | Rot: Startseite und Presse (Bilder laden nicht) |
| Regression      | Social Media Wall: Seiten und Dienst antworten wie vorher (5 Seiten)                                       | 1      | Grün | Rot: Dienst antwortet mit Fehler |
| Regression      | Kurssuche: Trefferzahl und Spitzentreffer wie vorher (alle Kurse, „Management“)                            | 1      | Grün | Rot: 5 der 10 Spitzentreffer fehlen |
| Regression      | Downloadsuche: Trefferzahl und Spitzentreffer wie vorher („AME“, „Fraunhofer“)                             | 1      | Grün | Grün |
| **Gesamt**      |                                                                                                            | **139** | | |

**Firefox (Stichprobe MAN-03):** Smoketest (12 Prüfungen) und die Bildvergleiche der Komponentenseiten, der echten Seiten und der Fehlerseite (45). Auf TEST grün. Für DEV gibt es keinen Vorher-Stand in Firefox.

## Komponenten mit automatisiertem Dialogtest

- **Priorisiert (11):** Section, Teaser, Presse, Event, Messe, Formular, Slider, Gallery, Businesscard, Filter, Newsroom.
- **Weitere (32):** FAQ Eintrag, Reiternavigation, Textblock, Social Media Wall, Karussell, Visitenkarten-Übersicht, Projekte - Produkte, Verweis, Lightbox, Slider klein, Kontaktbox, Newsticker, Externer Teaser, Herunterladen, Bild-Leiste, Parallelnavigation, Text mit Inline-Bildern, Link, Breites Bild, Teaser-Übersicht, Teaser gemischt, Slider groß Bild-Slide, Filmstrecke, Bühne, Bühne Bild, Bühne Video, Contentnavigation, Formularfelder Texteingabe, Dropdown, Datum, Kontrollkästchen und Datei-Upload.
- **Nur auf TEST mit Vorher-Stand (16):** die letzten 16 der weiteren Komponenten, ab „Text mit Inline-Bildern“.
