# Testplan: Migration der Fraunhofer-Website auf AEM 6.5 LTS

|                          |                                                                                                                        |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| **Projekt**              | Migration der Fraunhofer-Website auf AEM 6.5 LTS (Anforderung: FHGWCMS-2415 / FHGWCMS-2416)                            |
| **Dokument**             | Testplan, Version 0.9 (Entwurf zur Abstimmung)                                                                         |
| **Stand**                | 07.12.2026                                                                                                             |
| **Erstellt von**         | Andreas Jünemann (Testmanagement, eggs)                                                                                |
| **Adressaten**           | Fraunhofer (Fachbereich, Projektleitung), Jan-Erik Timme (Tech Lead eggs, Ansprechpartner für Fraunhofer) |
| **Zugehöriges Dokument** | Manuelle Testfälle, Automatisierte Testfälle                                                                           |

---

## 1. Zusammenfassung

**Ziel:** Nach dem Wechsel auf AEM 6.5 LTS soll die Fraunhofer-Website für Redaktion und Besucher so funktionieren und aussehen wie vorher.

**Vorgehen in drei Sätzen:**

- Wir prüfen zuerst, was durch das Upgrade technisch betroffen ist (z. B. Suche, Formulare, Navigation, Assets, Visitenkartenimport).
- Wiederkehrende Prüfungen laufen automatisiert (139 Testfälle, dazu Stichproben in Firefox). Was die Automatisierung nicht abdeckt, prüfen wir manuell (9 Testfälle).
- Getestet wird zuerst auf DEV, danach auf TEST, jeweils gegen den gesicherten Stand vor dem Upgrade (Kapitel 3).

**Stand der Vorbereitung:**

| Bereich                                                                   | Stand         | Bemerkung                                                            |
| ------------------------------------------------------------------------- | ------------- | -------------------------------------------------------------------- |
| AEM-Basisfunktionen (Seiten, Versionen, Veröffentlichen, Assets)          | Abgedeckt     | Automatisiert, auf DEV und TEST geprüft                              |
| Fraunhofer-Komponenten (Dialoge, Darstellung)                             | Abgedeckt     | 43 Komponenten und Varianten automatisiert (Kapitel 12, Nr. 4) |
| Angepasste Bedienelemente (Overlays), Fehlerseite, Sprachen               | Abgedeckt     | Automatisiert, Umfang laut Liste des Tech Leads         |
| LDAP-/Visitenkartenimport                                                 | Abgedeckt     | Import, Karte finden, einsetzen und Daten prüfen automatisiert (nur TEST) |
| Formulare, Mailversand, Double Opt-in                                     | Klärung offen | Testbares Formular und Mail-Empfang fehlen noch         |
| Globale Suche, Suchindizes                                                | Abgedeckt     | Automatisiert, nur auf TEST möglich (Kapitel 12, Nr. 6) |
| Navigation                                                                | Abgedeckt     | Automatisiert: Links wie vorher, Änderung erscheint auf Publish      |
| Optik echter Seiten                                                       | Abgedeckt     | 9 Seiten per Bildvergleich (Kapitel 12, Nr. 9)                        |
| RSS-Feeds, Event und Messe, Kurs- und Downloadsuche                       | Abgedeckt     | Automatisiert: Einträge, Treffer und Aussehen wie vorher              |
| Social Media Wall                                                         | Abgedeckt     | Automatisiert. Die Wall zeigt auch in der Produktion keine Beiträge |

**Wichtigste offene Punkte:** Mailversand und Double Opt-in, produktive Nutzung der Funktionen, vollständige Komponentenliste. Die Übersicht steht in Kapitel 12.

**Zeitplan:** Testbeginn frühestens 04.12.2026. Ein konkreter Endtermin ist nicht vorgegeben. Bis zum Testbeginn werden die Antworten zu allen offenen Punkten in Kapitel 12 benötigt.

---

## 2. Ausgangslage und Ziel

### Was ändert sich?

Die Website läuft auf Adobe Experience Manager (AEM). Fraunhofer wechselt auf die Version 6.5 LTS. Dafür werden technische Grundlagen erneuert (laut FHGWCMS-2415):

- Der Fraunhofer-Code wird auf eine neuere Java-Version umgestellt und läuft künftig in der Laufzeitumgebung von AEM 6.5 LTS.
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
2. **Vorher-/Nachher-Vergleich:** Referenz ist der Stand von DEV und TEST vor dem Upgrade, mit dem eingespielten Produktionsinhalt. Dieser Vorher-Stand wird vor dem Upgrade erfasst und danach nicht neu erzeugt, sonst ginge er verloren. Nach dem Upgrade testen wir jede Umgebung gegen ihren eigenen Vorher-Stand. Verglichen werden Funktion, Inhalt und Aussehen.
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

### Abdeckung der Stufen „AEM-Basisfunktionen“ und „Komponenten“

Beide Stufen laufen automatisiert über die echte Redaktionsoberfläche. Testdaten entstehen nur in den Testbereichen und werden danach entfernt.

**AEM-Basisfunktionen** (12 Testfälle): die tägliche Arbeit der Redaktion.

| Bereich              | Geprüft wird                                                                                              |
| -------------------- | --------------------------------------------------------------------------------------------------------- |
| Seiten               | Anlegen, bearbeiten und löschen (über das Menü und per Tastatur), kopieren, verschieben, umbenennen      |
| Eigenschaften        | Titel, Untertitel, Beschreibung und Tags speichern und wieder anzeigen                                    |
| Inhalt               | Komponente einfügen und entfernen                                                                         |
| Versionen            | Version speichern, Seite ändern, Version wiederherstellen                                                 |
| Veröffentlichung     | Veröffentlichen und zurücknehmen, jeweils mit Prüfung auf Publish                                         |
| Assets               | Bild hochladen und verarbeiten lassen, in einer Seite verwenden, Anzahl der Verweise prüfen, über die Suche finden |

**Komponenten** (80 Testfälle): die Fraunhofer-Komponenten im Editor und auf Publish.

| Bereich                | Geprüft wird                                                                                                                                     |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Dialoge (43 Komponenten) | Der richtige Dialog öffnet, alle Reiter sind vorhanden, Felder und Werte entsprechen dem Vorher-Stand. Leere Felder werden gemeldet           |
| Befüllen               | FAQ mit Textblock befüllen, speichern, im Editor und auf Publish prüfen                                                                          |
| Darstellung (36 Seiten) | Bildvergleich der Beispielseiten der Komponenten und einer Testseite auf Publish gegen den Vorher-Stand. Kein Bild des eigenen Servers darf fehlerhaft laden |

Welche 43 Komponenten einen Dialogtest haben, steht im Dokument „Automatisierte Testfälle“.

**Grenzen:**

- Geprüft wird, ob alles wie vorher ist. Fachliche Feinheiten der Komponenten prüfen wir nicht gegen eine Beschreibung (Grundsatz 6).
- Befüllen und Veröffentlichen prüfen wir nur für FAQ mit Textblock.
- „Karussell“ und „Textblock extern“ haben wegen wechselnder Inhalte nur den Dialogtest, „Text mit Asset“ hat wegen wechselnder Reiter keinen.
- Die Darstellung prüfen wir nur auf Publish, nicht im Editor.
- Die Version, die vor dem Löschen eines Assets entsteht, ist über die Oberfläche nicht prüfbar (MAN-08, MAN-09).

### Zusammenspiel von automatisiert und manuell

- **Automatisiert:** Alle Prüfungen laufen über die echte Redaktionsoberfläche. Testdaten entstehen nur in eigenen Testbereichen und werden danach entfernt. Echte Inhalte werden nur gelesen.
- **Bildvergleich:** Nur auf Publish, die Redaktionsoberfläche (Author) braucht keinen Bildvergleich. Verglichen wird so genau, dass schon ein einzelnes fehlendes Bild oder Symbol als Abweichung gilt. Zusätzlich darf kein Bild der Website fehlerhaft laden.
- **Wechselnde Inhalte:** Einige Seiten zeigen Listen, die sich ohne Zutun ändern: die Meldungen der Presseseite, die künftigen Messen und die aktuellen Presseinformationen auf der Startseite und der Beispielseite „Newsticker“. Die Presseinformationen kommen direkt aus der Produktion, weil mit deren Inhalt auch die Adresse ihres Feeds auf DEV und TEST kam. Das ist laut Tech Lead gewollt, um nah am Verhalten der Produktion zu testen. Für diese Listen prüfen wir, dass sie vorhanden und vollständig sind (Einträge mit Titel und Link, Bilder laden). Ihr Inhalt wird nicht verglichen, der Rest der Seite schon. Eine Messen-Liste ohne künftige Termine ist erlaubt und wird als Hinweis gemeldet.
- **Browser und Bildschirm:** Die Tests konzentrieren sich auf den Desktop mit Chrome. Als zweiter Desktop-Browser kommt Firefox dazu, weil er Seiten anders darstellt als Chrome und Edge: Smoketest und Bildvergleiche laufen automatisiert, die Bedienung prüft eine Stichprobe von Hand (MAN-03). Smartphones und Tablets sind nicht im Umfang.
- **Manuell:** Siehe Kapitel 5 und das Dokument „Manuelle Testfälle".

---

## 4. Testumfang

### 4.1 Prioritäten und Abdeckung

Die Reihenfolge folgt den gesicherten Annahmen (Stand 04.11.2026). Sie gilt, bis Fraunhofer die fachliche Priorität bestätigt.

| Prio | Bereich                                                                                        | Automatisiert                                                                                                                                                      | Manuell                | Stand                                                 |
| ---- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- | ----------------------------------------------------- |
| 1    | AEM-Basisfunktionen                                                                            | 12 Tests zu: Seiten anlegen, bearbeiten, löschen, kopieren, verschieben, umbenennen, Eigenschaften, Tags, Komponente einfügen, Version, Veröffentlichen, Asset hochladen, verwenden und finden | MAN-01                 | Abgedeckt                                             |
| 2    | Formulare inkl. Mailversand und Double Opt-in                                                  | Nur Dialog und Darstellung der Formular-Komponente                                                                                                                 | MAN-04, MAN-05, MAN-06 | Klärung offen                        |
| 3    | Globale Suche und Suchindizes                                                                  | 12 Suchfälle mit Filtern und Wartezeit gegen den Vorher-Stand (nur TEST), Filterseite über Tags | MAN-07 | Suchbegriffe bestätigen |
| 4    | Navigation                                                                                     | Links gegen den Vorher-Stand und erreichbar, geänderter Navigationstitel erscheint auf Publish, Header und Footer im Smoketest                                    | –                      | Abgedeckt                                             |
| 4    | Asset-Verwaltung                                                                               | Upload, Verwendung in einer Seite mit Anzahl der Verweise, Suche, Asset-Suche im Redaktionsdialog, Datei-Auswahl im Download-Dialog                               | MAN-08, MAN-09         | Teilweise (Kapitel 12, Nr. 13)           |
| 4    | Visitenkartenimport (LDAP)                                                                     | Import, Karte im Asset-Finder finden, in eine Seite einsetzen, Daten prüfen (nur TEST)                                                                             | –                      | Abgedeckt                                             |
| 5    | RSS-Feed, Social Media Wall, Event, Messe, Kurssuche, Downloadsuche, Hreflang, adaptive Bilder | Hreflang und Sprachwahl (13 Seitenpaare), Bilder in drei Fenstergrößen, RSS-Feeds, Event- und Messelisten mit Detailseite, Kurssuche, Downloadsuche, Aussehen der Messe- und Veranstaltungsseiten, Social Media Wall (Seiten und Dienst); Dialoge und Darstellung von Event und Messe                                               | –                      | Zunächst Smoke-Tiefe, Ausbau nach Nutzung             |
| 6    | Overlays und visuelle Regression                                                               | 6 Overlay-Tests (inkl. Baum wiederherstellen ausführen), Bildvergleiche auf Publish (35 Komponentenseiten, eine Testseite, 9 echte Seiten, Fehlerseite), Fehlerseiten Deutsch und Englisch | –                      | Mindestumfang abgedeckt                               |
| –    | Weitere Komponenten (von rund 40)                                                              | 43 Dialoge: 11 priorisierte und 32 weitere; Darstellung siehe Prio 6 | MAN-02 | Auswahl bestätigen |
| –    | Technische Bausteine (Systembausteine aktiv, Veröffentlichung zu Publish nicht blockiert)      | Im Smoketest                                                                                                                                                       | –                      | Abgedeckt                                             |
| –    | ACL-Tool (Berechtigungswerkzeug)                                                               | 2 Tests: Konsole erreichbar, Bausteine aktiv                                                                                                                       | –                      | Abgedeckt (laut Tech Lead nur technisch) |
| –    | Benutzerverwaltung (Useradmin)                                                                 | Oberfläche lädt (Smoketest)                                                                                                                                        | –                      | Abgedeckt, Funktionen unverändert                     |

### 4.2 Nicht im Umfang

| Thema                                           | Grund                                                                                              |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Berechtigungs- und Rollentests                  | Laut Tech Lead nicht nötig, grundlegende Berechtigungen gelten wie zuvor              |
| LDAP-Login und Authentifizierung                | Nicht Teil der Phase, getestet wird nur der Visitenkartenimport                                    |
| LDAP-Import auf DEV                             | DEV ist dauerhaft ohne LDAP-Anbindung                                                              |
| Globale Suche auf DEV                           | Auf DEV nicht eingerichtet, die globale Suche wird nur auf TEST geprüft                            |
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
| MAN-02 | Weitere Komponenten     | Komponenten, die nicht unter den 43 automatisierten sind (z. B. Text mit Asset, Linkliste als Ganzes) | Die übrigen sind automatisiert (Kapitel 4.1) | Mittel  | Komponentenliste (Kapitel 12, Nr. 4)          |
| MAN-03 | Zweiter Desktop-Browser | Wichtige Seiten und die Redaktionsoberfläche funktionieren auch in Firefox | Smoketest und Bildvergleiche laufen automatisiert in Firefox, von Hand bleibt die Bedienung als Stichprobe | Niedrig | Browser-Wahl (Kapitel 12, Nr. 7)              |

### 5.2 Offene Themen (Klärung offen)

| ID     | Bereich                       | Ziel                                                                                               | Begründung                                                                  | Prio      | Klärung                                                       |
| ------ | ----------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | --------- | ------------------------------------------------------------- |
| MAN-04 | Formular, Funktion            | Pflichtfelder, Hinweise, Absenden und Danksagung funktionieren                                     | Kritisch für Besucher, nicht automatisiert                                  | Sehr hoch | Testbares Formular in TEST benennen                           |
| MAN-05 | Formular, Mailversand         | Mail kommt mit korrektem Absender, Betreff, Inhalt und Anhang an                                   | Mails wären bei Automatisierung ein Spam-Risiko, daher gezielt von Hand     | Sehr hoch | **Offen:** Test-Postfach, aktiver Mailversand in TEST         |
| MAN-06 | Double Opt-in                 | Bestätigungsmail, Bestätigungslink, Aktivierung der Anmeldung                                      | Gleicher Grund wie MAN-05                                                   | Sehr hoch | **Offen:** Formular, Mail-Empfang, Nachweis des Anmeldestatus |
| MAN-07 | Globale Suche und Suchindizes | Suche über das Eingabefeld der Startseite und die Vorschlagsliste wie vorher | Die Suchfälle sind automatisiert (Kapitel 4.1), von Hand bleiben Eingabefeld und Vorschläge | Mittel    | Testtiefe und Suchbegriffe abstimmen             |

### 5.3 Betroffene Funktionen mit Anpassungen im Code

| ID     | Bereich                        | Ziel                                                                                           | Begründung                                                                   | Prio   | Klärung                                                     |
| ------ | ------------------------------ | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------ | ----------------------------------------------------------- |
| MAN-08 | Version vor dem Löschen        | Vor dem Löschen eines Assets entsteht automatisch eine Version                                 | Versionierung beim Löschen ist betroffen, in der Oberfläche nicht sichtbar   | Hoch   | Kapitel 12, Nr. 13                                          |
| MAN-09 | Asset wiederherstellen         | Ein gelöschtes Asset wird wiederhergestellt                                                    | Wiederherstellung betroffen, die Assets-Konsole bietet keinen Weg an         | Hoch   | Kapitel 12, Nr. 13                                          |

### 5.4 Wichtiger Hinweis

Die Tests MAN-04 bis MAN-06 hängen von Voraussetzungen ab, die noch nicht geklärt sind (Kapitel 12). Ohne diese ist nur prüfbar, ob die Funktion startet, nicht ob die Mail ankommt und die Anmeldung aktiviert wird. MAN-08 und MAN-09 brauchen eine technische Klärung (Kapitel 12, Nr. 13). Welche echten Beispiele oder Daten je Test fehlen, steht im Dokument „Manuelle Testfälle" (Übersicht, Spalten „Benötigt" und „Status"). Dort ist auch vermerkt, welche Tests einen Vergleich „wie vorher" mit dem Vorher-Stand brauchen (Kapitel 3).

---

## 6. Testumgebungen und Testdaten

| Umgebung                              | Zweck                                                     | Besonderheit                     |
| ------------------------------------- | --------------------------------------------------------- | -------------------------------- |
| DEV (Author und Publish)              | Erster Test nach dem Upgrade                              | Kein LDAP-Import, keine globale Suche |
| TEST (Author und Publish)             | Zweiter Test nach dem Upgrade                             | LDAP-Import und globale Suche nur hier testbar |

**Testdaten:**

- **Schreibende Tests** laufen nur in eigenen Testbereichen (Seiten, Visitenkarten, Dateien jeweils unter „fhgtest"). Alles Angelegte wird danach entfernt.
- **Echte Inhalte** (z. B. die Seiten der Zentrale) werden nur gelesen.
- **Komponenten-Beispielseiten** (Samples) sind die Grundlage für Komponententests.
- **Zugangsdaten** liegen nicht im Dokument, sondern werden getrennt bereitgestellt.
- **Inhalt:** DEV und TEST enthalten den Inhalt der Produktion und die Beispielseiten, jeweils im Redaktionssystem und auf Publish. Die Beispielseiten sind gesichert und lassen sich bei Bedarf wieder einspielen.
- **Vorher-Stand:** Die Referenzen für Dialoge, Bildvergleiche, Navigation, Sprachverweise, Bilder, Feeds, Event und Messe sowie Kurs- und Downloadsuche liegen für DEV und TEST vor. Die Referenzen der globalen Suche und der Bildvergleiche in Firefox liegen nur für TEST vor.
- **Bekannte Unterschiede DEV und TEST** sind Inhalt, kein Fehler (z. B. Newsroom-Treffer, Social-Links).
- **Stand der Upgrades:** Kapitel 12, Nr. 12.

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
| Veröffentlichung auf Publish blockiert (auf DEV und TEST schon mehrfach aufgetreten) | Änderungen kommen nicht an | Smoketest als Vorstufe, Prüfung der Zustellung |
| Inhalte ändern sich ohne Zutun (Meldungen, Termine, Feeds der Produktion) | Falsche Abweichungen im Vorher-/Nachher-Vergleich | Wechselnde Listen nur auf Vorhandensein prüfen, den Rest der Seite vergleichen (Kapitel 3) |
| Bildvergleiche hängen vom Testrechner ab                       | Abweichungen bei Schrift ohne Fehler der Website | Vergleiche immer in derselben Umgebung ausführen, Abweichungen bewerten |
| Endtermin nicht vorgegeben                                     | Testende verschiebt sich                      | Fortschritt und Kriterien regelmäßig berichten                                                                                                                          |

---

## 12. Offene Punkte

Alle Antworten werden bis zum Testbeginn am 04.12.2026 benötigt. „Benötigt für" nennt, wofür die jeweilige Antwort gebraucht wird.

| Nr. | Thema | Frage | Verantwortlich | Benötigt für | Stand |
| --- | --- | --- | --- | --- | --- |
| 1 | Mailversand | Gibt es in TEST ein Formular mit aktivem Mailversand? Wohin gehen Test-Mails? Ist der Mailserver korrekt angebunden? | Fraunhofer (über den Tech Lead weitergegeben) | MAN-04, MAN-05 | Offen |
| 2 | Double Opt-in | Gibt es ein Formular mit Double Opt-in? Wo ist der Anmeldestatus sichtbar? | Fraunhofer | MAN-06 | Offen |
| 3 | Produktive Nutzung | Welche Formulare, Feeds, Kurs- und Downloadsuchen sind im Einsatz? | Fraunhofer | MAN-04, Kurs- und Downloadsuche | Offen |
| 4 | Komponenten | Welche weiteren Komponenten (von rund 40) werden zuerst und wie tief geprüft? Vorschlag umgesetzt: alle Beispielseiten mit anklickbarer Komponente, 43 insgesamt (Liste im Dokument „Automatisierte Testfälle“). Für 16 davon liegt der Vorher-Stand nur für TEST vor. Genügt das? | Fraunhofer, Tech Lead | MAN-02 | Offen |
| 5 | Overlays | Gibt es weitere genutzte Overlays über die fünf bekannten hinaus? | Tech Lead | Umfang der Regressionstests | Offen |
| 6 | Suche und Suchindizes | Wie tief wird getestet, welche Suchbegriffe sind typisch? Vorschlag umgesetzt: 12 Suchfälle mit Trefferzahl, Spitzentreffern und Wartezeit. 6 davon sind einfache Begriffe (häufig, selten, Umlaut), 6 nutzen Wortgruppe oder Filter (PDF, alle Sprachen, ohne „Solar", Englisch). Genügen diese Begriffe? | Fraunhofer, eggs | MAN-07 | Offen |
| 7 | Desktop-Browser | Welcher zweite Desktop-Browser wird für die Stichprobe MAN-03 genutzt? Vorschlag: Firefox, weil er Seiten anders darstellt als Chrome und Edge, mit rund 17 % Anteil am Desktop in Deutschland (Edge rund 19 %). Nutzen die Redakteure am Arbeitsplatz Edge, prüfen wir die Redaktionsoberfläche zusätzlich kurz in Edge | eggs, Fraunhofer | MAN-03 | Vorschlag |
| 8 | Endtermin | Ein konkreter Endtermin ist nicht vorgegeben. Bei Bedarf mit dem Tech Lead abstimmen | eggs, Tech Lead | Planung | Offen |
| 9 | Seiten für den Bildvergleich | Genügen die vorgeschlagenen Seiten für den Bildvergleich echter Seiten (Startseite, Institute, Presse, Artikel mit Bildern, Inhaltsseite, Seite mit Formular), oder sollen weitere echte Seiten dazu? | Fraunhofer, Tech Lead | Bildvergleich echter Seiten | Offen |
| 10 | Event, Messe, Kurs- und Downloadsuche | Genügen die Seiten unter `/content/zv/de/veranstaltungen-messen` (Messen-Liste, Messe- und Veranstaltungs-Detailseite), die Kurssuche der Academy (`/content/academy/de/weiterbildung/suchergebnis`, Begriff „Management") und die Downloadsuche (`/content/iis-test/de/ff/amm/dltest`, Begriffe „AME" und „Fraunhofer"), oder sollen andere produktive Seiten und Begriffe geprüft werden? | Fraunhofer | Bildvergleich, Kurs- und Downloadsuche | Offen |
| 11 | Weitere Fehlerfälle (optional) | Gibt es eine geschützte Seite oder einen anderen erzeugbaren Fehlerfall (z. B. 403), den wir zusätzlich prüfen können? | Fraunhofer, Tech Lead | Optional | Offen |
| 12 | Zeitpunkt des Upgrades | Wann wird TEST aktualisiert? Bekannt: Das Redaktionssystem von DEV ist seit 30.11.2026 auf AEM 6.5 LTS aktualisiert, ob DEV-Publish ebenfalls, ist nicht geprüft. Der Vorher-Stand von DEV und TEST ist gesichert | Tech Lead | Testbeginn | Teilweise beantwortet |
| 13 | Assets nach dem Löschen (MAN-08, MAN-09) | Soll vor dem Löschen eines Assets automatisch eine Version entstehen, und wo ist sie sichtbar? Wie stellt die Redaktion ein gelöschtes Asset wieder her? In der Oberfläche ist beides nicht zu finden (DEV, 24.11.2026) | Tech Lead | MAN-08, MAN-09 | Offen |
| 14 | Bereitschaft von TEST | Steht TEST mit Produktionsinhalt, Beispielseiten und Veröffentlichung bereit? Antwort: ja, seit 27.11.2026. Der Vorher-Stand für TEST ist vollständig erfasst | Tech Lead | Testbeginn (Vorher-Stand TEST) | Beantwortet |
| 15 | Fehlermeldung | In welchem System und Projekt werden Fehler als Ticket gemeldet? Welche Angaben und welcher Ablauf (Zuweisung, Rückmeldung, Nachtest) sind vorgesehen? Antwort: Befunde zunächst sammeln und gesammelt an den Tech Lead übergeben, er legt bei Bedarf die Tickets an | Tech Lead | Testbeginn | Beantwortet |
| 16 | Baum wiederherstellen | Beim Öffnen von „Baum wiederherstellen" meldet der Browser schon vor dem Upgrade einen Skriptfehler in AEM selbst, auf DEV und TEST. Danach bleibt die Ladeanzeige stehen und die Schaltfläche „Wiederherstellen" gesperrt. Der automatische Test kommt nur durch, wenn er schneller klickt, als die Vorschau lädt. Ein grüner Test zeigt daher nicht, ob der Fehler behoben ist. Ist das Verhalten bekannt, und funktioniert „Baum wiederherstellen" für Redakteure in der Produktion? | Tech Lead | Bewertung nach dem Upgrade | Offen |
| 17 | Veröffentlichung auf DEV | War die Veröffentlichung auf DEV nach dem Upgrade abgeschaltet und wird sie wieder eingeschaltet? Antwort: ja, seit 01.12.2026 kommen Veröffentlichungen auf DEV wieder auf Publish an | Tech Lead | Tests auf DEV mit Veröffentlichung | Beantwortet |
