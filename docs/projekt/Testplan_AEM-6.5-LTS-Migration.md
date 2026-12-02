# Testplan: Migration der Fraunhofer-Website auf AEM 6.5 LTS

|                          |                                                                                                                        |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| **Projekt**              | Migration der Fraunhofer-Website auf AEM 6.5 LTS (Anforderung: FHGWCMS-2415 / FHGWCMS-2416)                            |
| **Dokument**             | Testplan, Version 0.8 (Entwurf zur Abstimmung)                                                                         |
| **Stand**                | 02.12.2026                                                                                                             |
| **Erstellt von**         | Andreas Jünemann (Testmanagement, eggs)                                                                                |
| **Adressaten**           | Fraunhofer (Fachbereich, Projektleitung), Jan-Erik Timme (Tech Lead eggs, Ansprechpartner für Fraunhofer) |
| **Zugehöriges Dokument** | Manuelle Testfälle                                                                                                     |

---

## 1. Zusammenfassung

**Ziel:** Nach dem Wechsel auf AEM 6.5 LTS soll die Fraunhofer-Website für Redaktion und Besucher so funktionieren und aussehen wie vorher.

**Vorgehen in drei Sätzen:**

- Wir prüfen zuerst, was durch das Upgrade technisch betroffen ist (z. B. Suche, Formulare, Navigation, Assets, Visitenkartenimport).
- Wiederkehrende Prüfungen laufen automatisiert (139 Testfälle, dazu Stichproben in Firefox). Was die Automatisierung nicht abdeckt, prüfen wir manuell (9 Testfälle).
- Getestet wird zuerst auf DEV, danach auf TEST. Als Vergleich dienen DEV und TEST (nach dem Einspielen des Produktionsinhalts, vor dem Upgrade) sowie die gesicherten Baselines und Referenzen.

**Stand der Vorbereitung:**

| Bereich                                                                   | Stand         | Bemerkung                                                            |
| ------------------------------------------------------------------------- | ------------- | -------------------------------------------------------------------- |
| AEM-Basisfunktionen (Seiten, Versionen, Veröffentlichen, Assets)          | Abgedeckt     | Automatisiert, auf DEV und TEST geprüft                              |
| Fraunhofer-Komponenten (Dialoge, Darstellung)                             | Abgedeckt     | 43 Komponenten und Varianten automatisiert (11 priorisierte, 32 weitere als Vorschlag, Kapitel 12, Nr. 4) |
| Angepasste Bedienelemente (Overlays), Fehlerseite, Sprachen               | Abgedeckt     | Automatisiert, Umfang laut Liste des Tech Leads         |
| LDAP-/Visitenkartenimport                                                 | Abgedeckt     | Import, Karte finden, einsetzen und Daten prüfen automatisiert (nur TEST) |
| Formulare, Mailversand, Double Opt-in                                     | Klärung offen | Testbares Formular und Mail-Empfang fehlen noch         |
| Globale Suche, Suchindizes                                                | Abgedeckt     | 12 Suchfälle mit Filtern und Wartezeit automatisiert (nur TEST, Vorschlag, Kapitel 12, Nr. 6) |
| Navigation                                                                | Abgedeckt     | Automatisiert: Links wie vorher, Änderung erscheint auf Publish      |
| Optik echter Seiten                                                       | Abgedeckt     | 9 Seiten per Bildvergleich (Vorschlag)                                |
| RSS-Feeds, Event und Messe, Kurs- und Downloadsuche                       | Abgedeckt     | Automatisiert: Einträge, Treffer und Aussehen wie vorher              |
| Social Media Wall                                                         | Abgedeckt     | Seiten und Dienst automatisiert. Der Dienst liefert auf DEV, TEST und in der Produktion keine Beiträge (Quelle nur Twitter/X) |

**Wichtigste offene Punkte:** Mailversand und Double Opt-in, produktive Nutzung der Funktionen, vollständige Komponentenliste. Die Übersicht steht in Kapitel 12.

**Zeitplan:** Testbeginn frühestens 04.12.2026. Ein konkreter Endtermin ist nicht vorgegeben. Bis zum Testbeginn werden die Antworten zu allen offenen Punkten in Kapitel 12 benötigt.

---

## 2. Ausgangslage und Ziel

### Was ändert sich?

Die Website läuft auf Adobe Experience Manager (AEM). Fraunhofer wechselt auf die Version 6.5 LTS. Dafür werden technische Grundlagen erneuert (laut FHGWCMS-2415):

- Java 8 wird zu Java 11 für den Fraunhofer-Code. Laufen wird er auf Java 21, der Laufzeitumgebung von AEM 6.5 LTS (laut Tech Lead, 27.11.2026).
- Das Bauwerkzeug und die Art, wie Dienste angemeldet werden, werden umgestellt.
- Mehrere Zusatzbibliotheken werden aktualisiert (u. a. für LDAP-Import, Social Media Wall, Berechtigungswerkzeug).
- Die Erstellung der Suchindizes wird angepasst.
- Fraunhofer-eigene Anpassungen der Redaktionsoberfläche („Overlays") werden geprüft und ggf. angepasst.

### Betroffene Funktionen

Globale Suche, Formulare mit Mailversand und Double Opt-in, LDAP-Import (Visitenkarten), Asset-Suche, Bildanzeige, Parallelnavigation, Event, Messe, RSS-Feed, Downloadsuche, Kurssuche, Header- und Footer-Zwischenspeicher, Versionierung beim Löschen, Wiederherstellung von Seiten und Assets, Hreflang-Verweise.

### Was heißt „erfolgreich"?

- Alle wichtigen Funktionen arbeiten wie vorher.
- Die gerenderten Seiten auf Publish sehen aus wie vorher.
- Es gibt keine offenen Fehler der Schwere „kritisch" oder „hoch" (Kapitel 7).

---

## 3. Teststrategie

### Grundsätze

1. **Risikobasiert:** Wir testen zuerst, was am stärksten vom Upgrade betroffen ist und was bei Ausfall am meisten schadet. Die Reihenfolge steht in Kapitel 4.
2. **Vorher-/Nachher-Vergleich:** Als Referenz dienen DEV und TEST mit dem neu eingespielten Produktionsinhalt. Wir prüfen die vorhandenen Baselines gegen diesen Stand und aktualisieren sie bei Bedarf, aber nur vor dem Upgrade. Nach dem Upgrade werden Baselines und Referenzen nicht neu erzeugt, sonst geht der Vorher-Stand verloren. Nach dem Upgrade testen wir jede Umgebung gegen ihren gesicherten Vorher-Stand. Verglichen werden Funktion, Inhalt und Aussehen.
3. **Erst DEV, dann TEST:** Gegen DEV wird entwickelt, deshalb wird DEV zuerst aktualisiert und getestet, danach TEST.
4. **Automatisiert, wo sinnvoll:** Wiederkehrende Abläufe der Redaktion laufen automatisch über die echte Oberfläche. So sind sie nach jeder Änderung schnell wiederholbar.
5. **Manuell, wo nötig:** Prüfen der Optik, Bedienbarkeit, Mailversand und Funktionen, für die es noch keine Automatisierung gibt.
6. **Realistisch bei der Tiefe:** Es gibt keine vollständigen Beschreibungen der Komponenten. Wir prüfen daher, ob Dialoge und Darstellung wie vorher sind. Fachliche Feinheiten klärt die Fachseite.

### Teststufen

| Stufe               | Frage                                                                              | Art                                          |
| ------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------- |
| Smoketest           | Ist die Umgebung betriebsbereit?                                                   | automatisiert, läuft vor allen anderen Tests |
| AEM-Basisfunktionen | Funktioniert die tägliche Redaktionsarbeit?                                        | automatisiert (plus manuell)                 |
| Komponenten         | Öffnen Dialoge korrekt, sieht die Seite aus wie vorher?                            | automatisiert (plus manuell)                 |
| Integration         | Arbeiten aktualisierte Werkzeuge zusammen (ACL-Tool, LDAP-Import)?                 | automatisiert (plus manuell)                 |
| Regression          | Funktionieren bekannte Risikostellen (Overlays, Fehlerseite, Sprachen) wie vorher? | automatisiert (plus manuell)                 |
| Manuelle Ergänzung  | Was die Automatisierung nicht abdeckt                                              | manuell                                      |

Die gesamte Suite dient zugleich als Regressionstest der Migration.

### Zusammenspiel von automatisiert und manuell

- **Automatisiert:** Alle Prüfungen laufen über die echte Redaktionsoberfläche. Testdaten entstehen nur in eigenen Testbereichen und werden danach entfernt. Echte Inhalte werden nur gelesen.
- **Bildvergleich:** Nur auf Publish, die Redaktionsoberfläche (Author) braucht keinen Bildvergleich.
- **Browser und Bildschirm:** Die Tests konzentrieren sich auf den Desktop mit Chrome. Automatisiert wird mit Chrome (Chromium) bei 1280 × 720 Pixeln. Als zweiter Desktop-Browser kommt Firefox dazu (eigene Darstellungs-Engine, Edge nutzt dieselbe wie Chrome): Smoketest und Bildvergleiche laufen automatisiert, die Bedienung prüft eine Stichprobe von Hand (MAN-03). Smartphones und Tablets sind nicht im Umfang.
- **Manuell:** Siehe Kapitel 5 und das Dokument „Manuelle Testfälle".

---

## 4. Testumfang

### 4.1 Prioritäten und Abdeckung

Die Reihenfolge folgt den gesicherten Annahmen (Stand 04.11.2026). Sie gilt, bis Fraunhofer die fachliche Priorität bestätigt.

| Prio | Bereich                                                                                        | Automatisiert                                                                                                                                                      | Manuell                | Stand                                                 |
| ---- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- | ----------------------------------------------------- |
| 1    | AEM-Basisfunktionen                                                                            | 12 Tests: Seiten anlegen, bearbeiten, löschen, kopieren, verschieben, umbenennen, Eigenschaften, Tags, Komponente einfügen, Version, Veröffentlichen, Asset-Upload, Asset verwenden und finden | MAN-01                 | Abgedeckt                                             |
| 2    | Formulare inkl. Mailversand und Double Opt-in                                                  | Nur Dialog und Darstellung der Formular-Komponente                                                                                                                 | MAN-04, MAN-05, MAN-06 | Klärung offen                        |
| 3    | Globale Suche und Suchindizes                                                                  | 12 Suchfälle mit Filtern und Wartezeit gegen den Vorher-Stand (nur TEST), Filterseite über Tags | MAN-07 | Suchbegriffe bestätigen |
| 4    | Navigation                                                                                     | Links gegen den Vorher-Stand und erreichbar, geänderter Navigationstitel erscheint auf Publish, Header und Footer im Smoketest                                    | –                      | Abgedeckt                                             |
| 4    | Asset-Verwaltung                                                                               | Upload, Verwendung in einer Seite mit Anzahl der Verweise, Suche, Asset-Suche im Redaktionsdialog, Datei-Auswahl im Download-Dialog                               | MAN-08, MAN-09         | Teilweise (Kapitel 12, Nr. 13)           |
| 4    | Visitenkartenimport (LDAP)                                                                     | Import, Karte im Asset-Finder finden, in eine Seite einsetzen, Daten prüfen (nur TEST)                                                                             | –                      | Abgedeckt                                             |
| 5    | RSS-Feed, Social Media Wall, Event, Messe, Kurssuche, Downloadsuche, Hreflang, adaptive Bilder | Hreflang und Sprachwahl (13 Seitenpaare), Bilder in drei Fenstergrößen, RSS-Feeds, Event- und Messelisten mit Detailseite, Kurssuche, Downloadsuche, Aussehen der Messe- und Veranstaltungsseiten, Social Media Wall (Seiten und Dienst); Dialoge und Darstellung von Event und Messe                                               | –                      | Zunächst Smoke-Tiefe, Ausbau nach Nutzung             |
| 6    | Overlays und visuelle Regression                                                               | 6 Overlay-Tests (inkl. Baum wiederherstellen ausführen), 12 Bildvergleiche auf Publish, 9 Bildvergleiche echter Seiten, Fehlerseiten Deutsch und Englisch                                         | –                      | Mindestumfang abgedeckt                               |
| –    | Weitere Komponenten (von rund 40)                                                              | 43: 11 priorisierte und 32 weitere (Dialog, 35 Seiten mit Darstellung auf Publish) | MAN-02 | Auswahl bestätigen |
| –    | Technische Bausteine (Systembausteine aktiv, Veröffentlichung zu Publish nicht blockiert)      | Im Smoketest                                                                                                                                                       | –                      | Abgedeckt                                             |
| –    | ACL-Tool (Berechtigungswerkzeug)                                                               | 2 Tests: Konsole erreichbar, Bausteine aktiv                                                                                                                       | –                      | Abgedeckt (laut Tech Lead nur technisch) |
| –    | Benutzerverwaltung (Useradmin)                                                                 | Oberfläche lädt (Smoketest)                                                                                                                                        | –                      | Abgedeckt, Funktionen unverändert                     |

### 4.2 Nicht im Umfang

| Thema                                           | Grund                                                                                              |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Berechtigungs- und Rollentests                  | Laut Tech Lead nicht nötig, grundlegende Berechtigungen gelten wie zuvor              |
| LDAP-Login und Authentifizierung                | Nicht Teil der Phase, getestet wird nur der Visitenkartenimport                                    |
| LDAP-Import auf DEV                             | DEV ist dauerhaft ohne LDAP-Anbindung                                                              |
| Globale Suche (Enterprise Search) auf DEV       | Auf DEV nicht eingerichtet, die globale Suche wird nur auf TEST geprüft                            |
| Bildvergleich der Redaktionsoberfläche (Author) | Laut Tech Lead nicht nötig                                                            |
| Smartphones und Tablets                         | Geringe Relevanz: Das Upgrade betrifft die Technik im Hintergrund, nicht die Gestaltung der Seiten |
| Last- und Performancetests                      | Nicht Teil des Auftrags. Auffälligkeiten bei der Suche werden manuell notiert                      |
| Entwicklertest und Fehlerbehebung  | Verantwortung Nhan Tran (eggs)                                                        |
| Echte Mails an Endkunden                        | Nur mit Test-Postfach und eindeutigen Testadressen                                    |

---

## 5. Manuelle Tests

Die manuellen Tests ergänzen die Automatisierung. Die Schritte stehen im separaten Dokument „Manuelle Testfälle". Gliederung nach Zweck:

### 5.1 Lücken der Automatisierung (Bedienung, Komponenten, Browser)

| ID     | Bereich                 | Ziel                                                                                                                       | Begründung                                                                                                                      | Prio    | Klärung                                       |
| ------ | ----------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------- | --------------------------------------------- |
| MAN-01 | Redaktionsarbeit        | Ein Rundgang durch die Redaktionsoberfläche fühlt sich an wie vorher                                                       | Bedienbarkeit und Auffälligkeiten lassen sich schlecht automatisch bewerten                                                     | Hoch    | –                                             |
| MAN-02 | Weitere Komponenten     | Komponenten, die nicht unter den 43 automatisierten sind (z. B. Text mit Asset, Linkliste als Ganzes) | 43 Komponenten und Varianten sind automatisiert | Mittel  | Komponentenliste (Kapitel 12, Nr. 4)          |
| MAN-03 | Zweiter Desktop-Browser | Wichtige Seiten und die Redaktionsoberfläche funktionieren auch in Firefox | Smoketest und Bildvergleiche laufen automatisiert in Firefox, von Hand bleibt die Bedienung als Stichprobe | Niedrig | Browser-Wahl (Kapitel 12, Nr. 7)              |

### 5.2 Offene Themen (Klärung offen)

| ID     | Bereich                       | Ziel                                                                                               | Begründung                                                                  | Prio      | Klärung                                                       |
| ------ | ----------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | --------- | ------------------------------------------------------------- |
| MAN-04 | Formular, Funktion            | Pflichtfelder, Hinweise, Absenden und Danksagung funktionieren                                     | Kritisch für Besucher, nicht automatisiert                                  | Sehr hoch | Testbares Formular in TEST benennen                           |
| MAN-05 | Formular, Mailversand         | Mail kommt mit korrektem Absender, Betreff, Inhalt und Anhang an                                   | Mails wären bei Automatisierung ein Spam-Risiko, daher gezielt von Hand     | Sehr hoch | **Offen:** Test-Postfach, aktiver Mailversand in TEST         |
| MAN-06 | Double Opt-in                 | Bestätigungsmail, Bestätigungslink, Aktivierung der Anmeldung                                      | Gleicher Grund wie MAN-05                                                   | Sehr hoch | **Offen:** Formular, Mail-Empfang, Nachweis des Anmeldestatus |
| MAN-07 | Globale Suche und Suchindizes | Suche über das Eingabefeld der Startseite und die Vorschlagsliste wie vorher | 12 Suchfälle mit Filtern und Wartezeit sind automatisiert, von Hand bleiben Eingabefeld und Vorschläge | Mittel    | Testtiefe und Suchbegriffe abstimmen             |

### 5.3 Betroffene Funktionen mit Anpassungen im Code

| ID     | Bereich                        | Ziel                                                                                           | Begründung                                                                   | Prio   | Klärung                                                     |
| ------ | ------------------------------ | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------ | ----------------------------------------------------------- |
| MAN-08 | Version vor dem Löschen        | Vor dem Löschen eines Assets entsteht automatisch eine Version                                 | Versionierung beim Löschen ist betroffen, in der Oberfläche nicht sichtbar   | Hoch   | Kapitel 12, Nr. 13                                          |
| MAN-09 | Asset wiederherstellen         | Ein gelöschtes Asset wird wiederhergestellt                                                    | Wiederherstellung betroffen, die Assets-Konsole bietet keinen Weg an         | Hoch   | Kapitel 12, Nr. 13                                          |

### 5.4 Wichtiger Hinweis

Die Tests MAN-04 bis MAN-06 hängen von Voraussetzungen ab, die noch nicht geklärt sind (Kapitel 12). Ohne diese ist nur prüfbar, ob die Funktion startet, nicht ob die Mail ankommt und die Anmeldung aktiviert wird. MAN-08 und MAN-09 brauchen eine technische Klärung (Kapitel 12, Nr. 13). Welche echten Beispiele oder Daten je Test fehlen, steht im Dokument „Manuelle Testfälle" (Übersicht, Spalten „Benötigt" und „Status"). Dort ist auch vermerkt, welche Tests einen Vergleich „wie vorher" brauchen. Dieser erfolgt gegen DEV, TEST und die gesicherten Baselines (Kapitel 3). Der Vorher-Stand ist vor dem Upgrade zu erfassen.

---

## 6. Testumgebungen und Testdaten

| Umgebung                              | Zweck                                                     | Besonderheit                     |
| ------------------------------------- | --------------------------------------------------------- | -------------------------------- |
| DEV (Author und Publish)              | Erster Test nach dem Upgrade                              | Kein LDAP, keine Enterprise Search |
| TEST (Author und Publish)             | Zweiter Test, enthält praktisch den Inhalt der Produktion | LDAP-Import und globale Suche nur hier testbar |

**Testdaten:**

- **Schreibende Tests** laufen nur in eigenen Testbereichen (Seiten, Visitenkarten, Dateien jeweils unter „fhgtest"). Alles Angelegte wird danach entfernt.
- **Echte Inhalte** (z. B. die Zentralverwaltung `/content/zv`) werden nur gelesen.
- **Komponenten-Beispielseiten** (`/content/samples`) sind die Grundlage für Komponententests.
- **Zugangsdaten** liegen nicht im Dokument, sondern werden getrennt bereitgestellt.
- **Vorher-Stand:** Die Referenzen für Dialoge und Bildvergleich stammen aus dem Stand vor der Migration. Sie liegen für DEV und TEST vor. Die Bildvergleiche der Beispielseiten (Samples) auf TEST wurden am 27.11.2026 gegen den neuen Inhalt geprüft und ergänzt. Referenzen für Navigation, Hreflang-Paare, Bilder, RSS-Feeds, Event und Messe, Kurs- und Downloadsuche sowie die Bildvergleiche echter Seiten liegen für DEV und TEST vor (25.11.2026), die der globalen Suche nur für TEST. Die Firefox-Baselines (45) liegen nur für TEST vor (30.11.2026). Alle Referenzen dürfen nach dem Upgrade nicht neu erzeugt werden. Sie wurden lokal erzeugt, ein Neuabgleich im Testlauf kann kleine Abweichungen bei Schrift zeigen.
- **Bekannte Unterschiede DEV und TEST** sind Inhalt, kein Fehler (z. B. Newsroom-Treffer, Social-Links).
- **Stand der Umgebungen (02.12.2026):** DEV hat den Inhalt der Produktion. Damit stehen für die Tests genug echte Beispiele zur Verfügung. Die Beispielseiten (Samples) hat der Tech Lead gesichert, sie lassen sich bei Bedarf wieder einspielen. Auf DEV stehen sie im Redaktionssystem und auf Publish bereit. DEV-Author ist seit 30.11.2026 auf AEM 6.5.3.LTS (Java 21) aktualisiert, ob DEV-Publish ebenfalls aktualisiert ist, ist nicht geprüft. Der Publish-Agent auf DEV ist deaktiviert, Veröffentlichungen kommen dort nicht auf Publish an (Kapitel 12, Nr. 17). TEST hat ebenfalls den Inhalt der Produktion und läuft noch auf dem alten Stand (AEM 6.5.25.0, Stand 30.11.2026). Veröffentlichungen kommen auf TEST an (vorher war für den Publisher eine falsche Adresse konfiguriert), die Beispielseiten stehen im Redaktionssystem und auf Publish bereit.

---

## 7. Bestehens- und Abbruchkriterien

*Entwurf zur Abstimmung.*

### Eingangskriterien (Testbeginn)

- Das Upgrade der jeweiligen Umgebung ist abgeschlossen.
- Der Smoketest ist grün.
- Zugänge, Testbereiche und Referenzstand sind verfügbar.

### Bestehenskriterien (Abnahme einer Umgebung)

- Alle Tests der Priorität „Sehr hoch" und „Hoch" sind bestanden oder mit dokumentierter Ausnahme freigegeben.
- Es gibt keine offenen Fehler der Schwere „kritisch" oder „hoch".
- Offene Fehler der Schwere „mittel" sind bekannt und mit Fraunhofer abgestimmt.
- Die gerenderten Seiten auf Publish weichen nicht erkennbar vom Vorher-Stand ab.

### Abbruchkriterien (Test pausieren)

- Der Smoketest schlägt fehl (Umgebung nicht betriebsbereit).
- Die Veröffentlichung auf Publish funktioniert nicht (Veröffentlichung blockiert).
- Anmeldung oder Erreichbarkeit der Umgebung sind nicht möglich.
- Ein kritischer Fehler blockiert viele weitere Tests.

Nach Behebung wird der Test mit dem Smoketest wieder aufgenommen.

---

## 8. Fehlerbehandlung und Berichtswesen

### Schweregrade

| Schwere  | Bedeutung                                              | Beispiel                                    |
| -------- | ------------------------------------------------------ | ------------------------------------------- |
| Kritisch | Kernfunktion oder Umgebung ausgefallen, keine Umgehung | Veröffentlichung kommt nicht auf Publish an |
| Hoch     | Wichtige Funktion fehlerhaft, Umgehung aufwendig       | Formular lässt sich nicht absenden          |
| Mittel   | Funktion eingeschränkt oder optischer Fehler           | Abweichendes Layout einer Komponente        |
| Niedrig  | Kleiner Mangel ohne Folge für die Arbeit               | Tippfehler in einer Meldung                 |

### Ablauf bei einem Fehler

1. **Dokumentieren:** Was, wo, welche Umgebung, Vergleich mit der alten Version, Screenshot.
2. **Melden:** Befunde mit Schwere in einer Befundliste sammeln und gesammelt an den Tech Lead übergeben. Er legt bei Bedarf die Tickets an (Kapitel 12, Nr. 15).
3. **Beheben:** Nhan Tran analysiert und behebt.
4. **Nachtesten:** Der betroffene Test und zugehörige Tests laufen erneut.
5. **Schließen:** Mit Freigabe durch das Testmanagement.

### Berichte und Nachweise

- Nach jedem Testlauf ein kurzer Statusbericht (bestanden, fehlgeschlagen, blockiert).
- Automatisierte Läufe erzeugen einen Bericht mit Screenshots und Verlauf.
- Manuelle Tests werden im Dokument „Manuelle Testfälle" mit Ergebnis und Datum festgehalten.
- Am Ende steht ein Abschlussbericht je Umgebung.

---

## 9. Rollen und Verantwortlichkeiten

*Rollen und Namen sind festgelegt.*

| Rolle                                    | Aufgaben                                                                  | Wer              |
| ---------------------------------------- | ------------------------------------------------------------------------- | ---------------- |
| Testmanagement (eggs)                    | Testplan, Steuerung, Berichte, Freigabeempfehlung                         | Andreas Jünemann |
| Testdurchführung (eggs)                  | Automatisierte und manuelle Tests, Fehlerdokumentation                    | Andreas Jünemann |
| Tech Lead (eggs)                         | Ansprechpartner für Fraunhofer, Upgrade, Umgebungen, technische Auskünfte | Jan-Erik Timme   |
| Entwicklertest und Fehlerbehebung (eggs) | Entwicklertest, Analyse und Behebung von Fehlern                          | Nhan Tran        |
| Fachbereich (Fraunhofer)                 | Fachliche Prioritäten, Testdaten, Abnahme der Ergebnisse                  | Fraunhofer       |
| Projektleitung (Fraunhofer)              | Entscheidungen, Freigabe, Klärung offener Punkte                          | Fraunhofer       |

---

## 10. Zeitplan

**Testbeginn frühestens 04.12.2026. Ein konkreter Endtermin ist nicht vorgegeben.**

| Phase            | Inhalt                                                                 | Voraussetzung              |
| ---------------- | ---------------------------------------------------------------------- | -------------------------- |
| 0. Vorbereitung  | Testplan abstimmen, offene Punkte klären, Referenzstand für DEV und TEST sichern (vor dem jeweiligen Upgrade) | Testplan freigegeben, TEST bereit |
| 1. Test auf DEV  | Smoketest, automatisierte und manuelle Tests, Fehlerbehebung, Nachtest | DEV aktualisiert           |
| 2. Test auf TEST | Wie Phase 1, zusätzlich LDAP-Import                                    | TEST aktualisiert          |
| 3. Abnahme       | Abschlussbericht, Freigabeempfehlung                                   | Bestehenskriterien erfüllt |

Die Phasen haben bewusst keine Daten. Die Dauer ergibt sich aus Fortschritt, Fehlern und den Abbruchkriterien.

---

## 11. Risiken

| Risiko                                                         | Auswirkung                                    | Gegenmaßnahme                                                                                                                                                           |
| -------------------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mailversand und Double Opt-in sind in TEST nicht testbar       | Fehler fallen erst in der Produktion auf      | Klärung mit Fraunhofer, bis dahin nur Start der Funktion prüfen                                                                                                         |
| Komponentenliste und Nutzung bleiben unklar                    | Wichtige Komponenten ungetestet               | Stichproben aus der Testumgebung, Liste von Fraunhofer anfordern                                                                                                        |
| Suchindizes sind falsch oder unvollständig                     | Treffer fehlen ohne Fehlermeldung             | Suchtreffer in MAN-07 mit der alten Version vergleichen. Zusätzlich bestätigt der Tech Lead, dass die Suchindizes korrekt aufgebaut wurden                              |
| Overlays sind inkompatibel mit geändertem Adobe-Code           | Redaktion verliert Funktionen                 | Mindestumfang automatisiert, vollständige Liste klären                                                                                                                  |
| Veröffentlichung auf Publish blockiert (DEV 10.–16.11.2026 und seit dem Upgrade 30.11.2026, TEST 24.–27.11.2026) | Änderungen kommen nicht an | Smoketest als Vorstufe, Prüfung der Zustellung                                                                                                                          |
| Baselines passen nicht zum neu eingespielten Inhalt            | Falsche Abweichungen im Vorher-/Nachher-Vergleich | Baselines gegen DEV und TEST prüfen und bei Bedarf aktualisieren, nur vor dem Upgrade. Später gegen TEST und die gesicherten Baselines testen                      |
| TEST steht vor dem Upgrade nicht rechtzeitig bereit            | Für TEST fehlt der Vorher-Stand, Vergleich nur gegen DEV möglich | Zeitpunkt der Upgrades abstimmen (Kapitel 12, Nr. 12). TEST erst aktualisieren, wenn der Vorher-Stand erfasst ist |
| Referenzbilder lokal erzeugt                                   | Kleine Abweichungen bei Schrift               | Vergleich in gleicher Umgebung, Abweichungen bewerten                                                                                                                   |
| Endtermin nicht vorgegeben                                     | Testende verschiebt sich                      | Fortschritt und Kriterien regelmäßig berichten                                                                                                                          |

---

## 12. Offene Punkte

Alle Antworten werden bis zum Testbeginn am 04.12.2026 benötigt. „Benötigt für" nennt, wofür die jeweilige Antwort gebraucht wird.

| Nr. | Thema | Frage | Verantwortlich | Benötigt für | Stand |
| --- | --- | --- | --- | --- | --- |
| 1 | Mailversand | Gibt es in TEST ein Formular mit aktivem Mailversand? Wohin gehen Test-Mails? Ist der Mailserver korrekt angebunden? | Fraunhofer (über den Tech Lead weitergegeben) | MAN-04, MAN-05 | Offen |
| 2 | Double Opt-in | Gibt es ein Formular mit Double Opt-in? Wo ist der Anmeldestatus sichtbar? | Fraunhofer | MAN-06 | Offen |
| 3 | Produktive Nutzung | Welche Formulare, Feeds, Kurs- und Downloadsuchen sind im Einsatz? | Fraunhofer | MAN-04, Kurs- und Downloadsuche | Offen |
| 4 | Komponenten | Welche weiteren Komponenten (von rund 40) werden zuerst und wie tief geprüft? Vorschlag umgesetzt (27.11.2026): alle Beispielseiten unter `/content/samples/de/components` mit anklickbarer Komponente, 43 insgesamt, der Vorher-Stand der 16 neuen nur auf TEST. Genügt das? | Fraunhofer, Tech Lead | MAN-02 | Offen |
| 5 | Overlays | Gibt es weitere genutzte Overlays über die fünf bekannten hinaus? | Tech Lead | Umfang der Regressionstests | Offen |
| 6 | Suche und Suchindizes | Wie tief wird getestet, welche Suchbegriffe sind typisch? Vorschlag umgesetzt (27.11.2026): 12 Suchfälle mit Trefferzahl, Spitzentreffern und Wartezeit. 6 davon sind einfache Begriffe (häufig, selten, Umlaut), 6 nutzen Wortgruppe oder Filter (PDF, alle Sprachen, ohne „Solar", Englisch). Genügen diese Begriffe? | Fraunhofer, eggs | MAN-07 | Offen |
| 7 | Desktop-Browser | Welcher zweite Desktop-Browser wird für die Stichprobe MAN-03 genutzt? Vorschlag (27.11.2026): Firefox, eigene Darstellungs-Engine und rund 17 % Anteil am Desktop in Deutschland (Edge rund 19 %, gleiche Engine wie Chrome). Nutzen die Redakteure am Arbeitsplatz Edge, prüfen wir die Redaktionsoberfläche zusätzlich kurz in Edge | eggs, Fraunhofer | MAN-03 | Vorschlag |
| 8 | Endtermin | Ein konkreter Endtermin ist nicht vorgegeben. Bei Bedarf mit dem Tech Lead abstimmen | eggs, Tech Lead | Planung | Offen |
| 9 | Seiten für den Bildvergleich | Genügen die vorgeschlagenen Seiten für den Bildvergleich echter Seiten (Startseite, Institute, Presse, Artikel mit Bildern, Inhaltsseite, Seite mit Formular), oder sollen weitere echte Seiten dazu? | Fraunhofer, Tech Lead | Bildvergleich echter Seiten | Offen |
| 10 | Event, Messe, Kurs- und Downloadsuche | Genügen die Seiten unter `/content/zv/de/veranstaltungen-messen` (Messen-Liste, Messe- und Veranstaltungs-Detailseite), die Kurssuche der Academy (`/content/academy/de/weiterbildung/suchergebnis`, Begriff „Management") und die Downloadsuche (`/content/iis-test/de/ff/amm/dltest`, Begriffe „AME" und „Fraunhofer"), oder sollen andere produktive Seiten und Begriffe geprüft werden? | Fraunhofer | Bildvergleich, Kurs- und Downloadsuche | Offen |
| 11 | Weitere Fehlerfälle (optional) | Gibt es eine geschützte Seite oder einen anderen erzeugbaren Fehlerfall (z. B. 403), den wir zusätzlich prüfen können? | Fraunhofer, Tech Lead | Optional | Offen |
| 12 | Zeitpunkt des Upgrades | Wann wird TEST aktualisiert? Bis dahin muss der Vorher-Stand für TEST erhalten bleiben. Bekannt: DEV-Author ist seit 30.11.2026 auf AEM 6.5.3.LTS aktualisiert, der Vorher-Stand von DEV und TEST ist gesichert. Ob DEV-Publish ebenfalls aktualisiert ist, ist nicht geprüft. Der Termin für TEST ist noch abzustimmen | Tech Lead | Testbeginn | Teilweise beantwortet |
| 13 | Assets nach dem Löschen (MAN-08, MAN-09) | Soll vor dem Löschen eines Assets automatisch eine Version entstehen, und wo ist sie sichtbar? Wie stellt die Redaktion ein gelöschtes Asset wieder her? In der Oberfläche ist beides nicht zu finden (DEV, 24.11.2026) | Tech Lead | MAN-08, MAN-09 | Offen |
| 14 | Bereitschaft von TEST | Wann stehen TEST mit Produktionsinhalt und Beispielseiten (Samples) sowie die Veröffentlichung wieder bereit? Antwort: seit 27.11.2026. Die Veröffentlichung scheiterte an einer falsch konfigurierten Adresse des Publishers, sie ist korrigiert. Die Beispielseiten wurden danach auf Publish veröffentlicht, der Vorher-Stand für TEST ist vollständig erfasst | Tech Lead | Testbeginn (Vorher-Stand TEST) | Beantwortet |
| 15 | Fehlermeldung | In welchem System und Projekt werden Fehler als Ticket gemeldet? Welche Angaben und welcher Ablauf (Zuweisung, Rückmeldung, Nachtest) sind vorgesehen? Antwort (27.11.2026): Befunde zunächst sammeln und gesammelt an den Tech Lead übergeben, er legt bei Bedarf die Tickets an | Tech Lead | Testbeginn | Beantwortet |
| 16 | Baum wiederherstellen | Beim Öffnen von „Baum wiederherstellen" meldet der Browser einen Skriptfehler in AEM selbst (`restoretree.min.js`, Funktion `fetchVersionsInfo`). Danach bleibt die Ladeanzeige stehen und die Schaltfläche „Wiederherstellen" gesperrt, auf DEV und TEST (26.11.2026, AEM 6.5.25.0). Der automatische Test kommt nur durch, wenn er schneller klickt, als die Vorschau lädt. Ist das Verhalten bekannt, und funktioniert „Baum wiederherstellen" für Redakteure in der Produktion? Auf DEV nach dem Upgrade (30.11.2026) laufen beide Tests grün, da der Test zeitabhängig ist, zeigt das noch nicht, ob der Skriptfehler behoben ist | Tech Lead | Bewertung nach dem Upgrade | Offen |
| 17 | Publish-Agent auf DEV | Der Publish-Agent `publish_aem-publish1-dev` ist seit dem Upgrade deaktiviert (30.11.2026, Adresse unverändert). Veröffentlichungen kommen auf DEV nicht auf Publish an. Wird er nach dem Upgrade wieder aktiviert? Bis dahin sind Tests mit Veröffentlichung auf DEV nicht aussagekräftig (Veröffentlichen und Zurücknehmen, FAQ bis Publish, Navigationstitel, Smoketest „Veröffentlichung") | Tech Lead | Tests auf DEV mit Veröffentlichung | Offen |

---

## Anhang: Automatisierte Tests im Überblick

Stand 02.12.2026. Gesamt: 139 Testfälle, dazu Stichproben in Firefox. Zusätzlich gibt es technische Selbsttests der Testwerkzeuge, die fachlich nicht relevant sind.

**Legende:** „DEV und TEST geprüft" heißt, der Test lief auf beiden Umgebungen grün. „Nur TEST" heißt, der Test ist nur auf TEST möglich. „Derzeit rot" heißt, der Test läuft, schlägt aber aus dem genannten Umgebungsgrund fehl (kein Fehler der Website). „Derzeit nicht möglich" heißt, der Test kann wegen der genannten Voraussetzung gerade nicht laufen.

| Bereich         | Testfall                                                                                                                                    | Anzahl | Stand                                                               |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ------------------------------------------------------------------- |
| Smoketest       | Anmeldung an AEM funktioniert (läuft vor jedem Testlauf)                                                                                    | 1      | DEV und TEST geprüft                                                |
| Smoketest       | Oberflächen Sites, Assets, Posteingang, Tools und Benutzerverwaltung laden fehlerfrei                                                       | 5      | DEV und TEST geprüft                                                |
| Smoketest       | Seiteneditor öffnet eine echte Seite                                                                                                        | 1      | DEV und TEST geprüft                                                |
| Smoketest       | Publish liefert die Startseite aus                                                                                                          | 1      | DEV und TEST geprüft                                                |
| Smoketest       | Publish zeigt die Fraunhofer-Fehlerseite                                                                                                    | 1      | DEV und TEST geprüft                                                |
| Smoketest       | Alle Systembausteine sind aktiv                                                                                                             | 1      | DEV und TEST geprüft                                                |
| Smoketest       | Veröffentlichung zu Publish ist nicht blockiert                                                                                             | 1      | DEV und TEST geprüft          |
| Smoketest       | Tag-Verwaltung ist erreichbar und enthält die Samples-Tags                                                                                  | 1      | DEV und TEST geprüft                      |
| Smoketest       | Samples-Inhalte liegen auf Author und Publish                                                                                               | 1      | DEV und TEST geprüft |
| Basisfunktionen | Seite anlegen, bearbeiten und löschen (zwei Wege)                                                                                           | 2      | DEV und TEST geprüft                                                |
| Basisfunktionen | Seite kopieren                                                                                                                              | 1      | DEV und TEST geprüft                                                |
| Basisfunktionen | Seite verschieben                                                                                                                           | 1      | DEV und TEST geprüft                                                |
| Basisfunktionen | Seite umbenennen                                                                                                                            | 1      | DEV und TEST geprüft                                                |
| Basisfunktionen | Seiteneigenschaften pflegen                                                                                                                 | 1      | DEV und TEST geprüft                                                |
| Basisfunktionen | Tag in den Seiteneigenschaften setzen                                                                                                       | 1      | DEV und TEST geprüft                                                |
| Basisfunktionen | Komponente einfügen und entfernen                                                                                                           | 1      | DEV und TEST geprüft                                                |
| Basisfunktionen | Version erstellen und wiederherstellen                                                                                                      | 1      | DEV und TEST geprüft                                                |
| Basisfunktionen | Seite veröffentlichen und zurücknehmen, mit Prüfung auf Publish                                                                             | 1      | DEV und TEST geprüft |
| Basisfunktionen | Bild in die DAM hochladen und verarbeiten lassen                                                                                            | 1      | DEV und TEST geprüft                                                |
| Basisfunktionen | Bild in einer Seite verwenden, Anzahl der Verweise prüfen, über die Suche finden                                                            | 1      | DEV und TEST geprüft                                           |
| Komponenten     | Dialoge von 43 Komponenten: 11 priorisierte (Section, Teaser, Presse, Event, Messe, Formular, Slider, Gallery, Businesscard, Filter, Newsroom), 16 weitere (FAQ Eintrag, Reiternavigation, Textblock, Social Media Wall, Karussell, Visitenkarten-Übersicht, Projekte - Produkte, Verweis, Lightbox, Slider klein, Kontaktbox, Newsticker, Externer Teaser, Herunterladen, Bild-Leiste, Parallelnavigation) und 16 weitere ab 27.11.2026 (Text mit Inline-Bildern, Link, Breites Bild, Teaser-Übersicht, Teaser gemischt, Slider groß Bild-Slide, Filmstrecke, Bühne, Bühne Bild, Bühne Video, Contentnavigation, Formularfelder Texteingabe, Dropdown, Datum, Kontrollkästchen und Datei-Upload) | 43 | DEV und TEST geprüft, die 16 neuen nur TEST |
| Komponenten     | FAQ mit Textblock befüllen, Inhalt im Editor und auf Publish                                                                                | 1      | DEV und TEST geprüft                                                |
| Komponenten     | Darstellung auf Publish wie vorher (35 Komponentenseiten und eine Testseite) | 36 | DEV und TEST geprüft, die 10 neuen Seiten nur TEST |
| Integration     | ACL-Tool ist erreichbar und aktiv                                                                                                           | 2      | DEV und TEST geprüft                                                |
| Integration     | LDAP-/Visitenkartenimport funktioniert                                                                                                      | 1      | Nur TEST (LDAP in DEV nicht angebunden)                             |
| Integration     | Importierte Visitenkarte im Asset-Finder finden, in eine Seite einsetzen, Daten prüfen                                                      | 1      | nur TEST, geprüft                                              |
| Regression      | Asset-Suchen „Visitenkarten" und „Externe Links"                                                                                            | 2      | DEV und TEST geprüft                                                |
| Regression      | Download-Dialog: Datei per Ziehen und Ablegen setzen und ersetzen                                                                           | 1      | DEV und TEST geprüft                                                |
| Regression      | „Baum wiederherstellen" erreichbar                                                                                                          | 1      | DEV und TEST geprüft                                                |
| Regression      | „Baum wiederherstellen" stellt eine gelöschte Unterseite wieder her                                                                         | 1      | DEV und TEST: nur zeitabhängig erfolgreich, Skriptfehler in AEM (Kapitel 12, Nr. 16) |
| Regression      | Fehlerseite (404) sieht aus wie vorher                                                                                                      | 1      | DEV und TEST geprüft |
| Regression      | Sprachwahl Deutsch und Englisch öffnet die passende Gegenseite                                                                              | 2      | DEV und TEST geprüft                                                |
| Regression      | Hreflang-Verweise zwischen den Sprachfassungen stimmen                                                                                      | 1      | DEV und TEST geprüft                                                |
| Regression      | Filterseite liefert Treffer über Tags                                                                                                       | 1      | DEV und TEST geprüft |
| Regression      | Navigation: Links der Menüs wie vorher und erreichbar                                                                                       | 1      | DEV und TEST geprüft |
| Regression      | Navigation: geänderter Navigationstitel erscheint auf Publish                                                                               | 1      | DEV und TEST geprüft     |
| Regression      | Hreflang: 12 weitere Seitenpaare verweisen gegenseitig aufeinander                                                                          | 1      | DEV und TEST geprüft |
| Regression      | Bilder laden in drei Fenstergrößen, scharf und unverändert                                                                                  | 1      | DEV und TEST geprüft |
| Regression      | Fehlerseiten zeigen auf Deutsch und Englisch das Fraunhofer-Design                                                                          | 1      | DEV und TEST geprüft |
| Regression      | RSS-Feeds: Aufbau und Einträge wie vorher                                                                                                   | 1      | DEV und TEST geprüft |
| Regression      | Event und Messe: Listen und Detailseite wie vorher                                                                                          | 1      | DEV und TEST geprüft |
| Regression      | Globale Suche: Trefferzahl, Spitzentreffer und Wartezeit wie vorher (12 Suchfälle, davon 6 mit Filter)                                                                       | 1      | Nur TEST (Enterprise Search auf DEV nicht eingerichtet)|
| Regression      | Optik echter Seiten: Startseite, Institute, Presse, Artikel mit Bildern, Inhaltsseite, Seite mit Formular, Messen-Liste, Messe- und Veranstaltungs-Detailseite wie vorher| 9      | DEV und TEST geprüft                       |
| Regression      | Social Media Wall: Seiten und Dienst antworten wie vorher (5 Seiten)                                                                        | 1      | DEV und TEST geprüft                       |
| Regression      | Kurssuche: Trefferzahl und Spitzentreffer wie vorher (alle Kurse, „Management")                                                             | 1      | DEV und TEST geprüft                       |
| Regression      | Downloadsuche: Trefferzahl und Spitzentreffer wie vorher („AME", „Fraunhofer")                                                              | 1      | DEV und TEST geprüft                       |
| **Gesamt** | | **139** |                                                                     |

Zusätzlich in Firefox (MAN-03): der Smoketest (12 Prüfungen) und die Bildvergleiche der Komponentenseiten, der echten Seiten und der Fehlerseite (45). Der Vorher-Stand dafür liegt nur für TEST vor (30.11.2026). Die Firefox-Läufe starten nur auf Anforderung.

**Hinweise:**

- **DEV (Vorher-Stand, AEM 6.5.25.0):** Produktionsinhalt und Beispielseiten (Samples) auf Author und Publish. Gesamtlauf am 24.11.2026: alle Tests grün. Seit 26.11.2026 sind 16 weitere Komponenten automatisiert (Dialoge und Bildvergleiche), die Bildvergleiche dieser 14 Seiten liegen seit 27.11.2026 auch für TEST vor. „Baum wiederherstellen" zeigt auf DEV und TEST einen Skriptfehler in AEM, die Ausführung gelingt nur zeitabhängig (Kapitel 12, Nr. 16).
- **DEV nach dem Upgrade (AEM 6.5.3.LTS, Java 21, erster Gesamtlauf am 30.11.2026 gegen den Vorher-Stand):** 272 Tests grün, 26 rot, 55 übersprungen (Capture-Läufe, Referenz-Erfassungen, LDAP und globale Suche nur TEST), 1 instabil. Rot sind vor allem 4 Tests wegen des deaktivierten Publish-Agents (Kapitel 12, Nr. 17), 11 Firefox-Tests, die in der Umgebung des Laufs nicht starteten (kein Befund), und 10 Bildvergleiche ohne DEV-Baseline (erwartet, Abweichungen gegen TEST einordnen). Der instabile Test (Newsroom) war einzeln 4 von 4 grün. Die Komponenten-Dialoge, die Bildvergleiche der 25 älteren Komponentenseiten, die echten Seiten, Navigation, Hreflang, Bilder, Feeds, Event und Messe, Suchen, Seitenaktionen, Asset-Upload, ACL-Tool und Overlays sind grün.
- **TEST (Stand 30.11.2026, Vorher-Stand, AEM 6.5.25.0):** Produktionsinhalt und Beispielseiten (Samples) auf Author und Publish, Veröffentlichung läuft wieder. Gesamtlauf am 27.11.2026: alle Tests grün, bis auf den bekannten Befund „Baum wiederherstellen" (Kapitel 12, Nr. 16).
- **Vorher-Stand:** Die Referenzen der Publish-Tests (Navigation, Hreflang-Paare, Bilder, Fehlerseiten, RSS-Feeds, Event und Messe, Kurs- und Downloadsuche, Bildvergleiche echter Seiten) wurden am 25.11.2026 für DEV und TEST erfasst, die der globalen Suche nur für TEST. Nach dem Upgrade werden sie nicht neu erzeugt.
- **Grundlage dieser Tabelle:** Läufe über die Kommandozeile und das Cockpit. Jeder Test lief auf den genannten Umgebungen grün, Abläufe mit Schreibzugriff dreimal hintereinander.
