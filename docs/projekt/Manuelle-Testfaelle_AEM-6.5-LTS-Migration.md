# Manuelle Testfälle: Migration auf AEM 6.5 LTS

Arbeitsdokument zum Testplan (Kapitel 5). Version 0.5, Stand 02.12.2026, Entwurf.

## Hinweise zur Durchführung

- **Reihenfolge:** Erst DEV, dann TEST. Jeden Test je Umgebung dokumentieren.
- **Vergleich:** Wo „wie vorher" oder „alte Version" steht, ist der Stand vor dem Upgrade gemeint. Er liegt für DEV gesichert vor (DEV ist seit 30.11.2026 aktualisiert). Für TEST liegt er auf der Umgebung selbst, solange dort noch die alte Software läuft, und ist **vor dem TEST-Upgrade** zu erfassen (Screenshots, Notizen oder automatisierte Referenzen, Testplan Kapitel 10, Phase 0). Nach dem Upgrade ist er auf der Umgebung nicht mehr verfügbar. Referenz sind die gesicherten Baselines und Referenzen sowie TEST mit dem neu eingespielten Produktionsinhalt. Sie werden bei Bedarf aktualisiert, aber nur vor dem Upgrade.
- **Schreibende Tests** nur in den Testbereichen: Seiten unter `/content/fhgtest`, Visitenkarten unter `/content/businesscards/fhgtest`, Dateien unter `/content/dam/fhgtest` (dort nur eigener Testordner). Fremde Inhalte nie löschen oder ändern.
- **Fehler** mit Schweregrad (Testplan, Kapitel 8), Screenshot und Vergleich zur alten Version in der Befundliste sammeln. Die Liste geht gesammelt an den Tech Lead, er legt bei Bedarf die Tickets an.
- **Ergebnis:** OK, Fehler (mit Nr. der Befundliste), Blockiert oder Entfällt.
- **Benötigt, Status, Vorher-Stand nötig** (Übersicht und bei jedem Test): *Benötigt* nennt die echten Beispiele oder Daten, die der Test braucht.
  - **Status Bereit:** Alles ist vorhanden.
  - **Status Teilweise bereit:** Ein Teil lässt sich schon prüfen. Was fehlt, steht beim Test.
  - **Status Offen:** Voraussetzung fehlt noch (Testplan, Kapitel 12). Test erst starten, wenn sie geklärt ist.
  - **Vorher-Stand nötig:** *Ja* heißt, mindestens ein Schritt vergleicht mit dem Stand vor dem Upgrade. Dieser Stand ist auf TEST vor dem Upgrade zu erfassen. *Teilweise* heißt, „wie vorher" ist ein Urteil; Ladezeiten und Auffälligkeiten vorher notieren. *Nein* heißt, der Test braucht keinen Vorher-Stand.

## Übersicht

| ID | Bereich | Prio | Umgebung | Benötigt (echte Beispiele, Daten) | Status | Vorher-Stand nötig |
|---|---|---|---|---|---|---|
| MAN-01 | Redaktionsarbeit | Hoch | DEV, TEST | – | Bereit | Teilweise |
| MAN-02 | Weitere Komponenten | Mittel | DEV, TEST | – (Beispielseiten unter `/content/samples`) | Bereit | Ja |
| MAN-03 | Zweiter Desktop-Browser | Niedrig | TEST | Firefox (Vorschlag) | Bereit | Ja |
| MAN-04 | Formular, Funktion | Sehr hoch | TEST | Testbares Formular, Testdaten | **Offen** | Nein |
| MAN-05 | Formular, Mailversand | Sehr hoch | TEST | Mailversand in TEST, Test-Postfach, Erwartung an die Mail | **Offen** | Nein |
| MAN-06 | Double Opt-in | Sehr hoch | TEST | Formular mit Double Opt-in, Mail-Empfang, Ort des Anmeldestatus | **Offen** | Nein |
| MAN-07 | Globale Suche und Suchindizes | Mittel | TEST | – (Begriffe wie in SEARCH-1) | Bereit | Ja |
| MAN-08 | Version vor dem Löschen | Hoch | DEV, TEST | Klärung, ob und wo die Version sichtbar ist | **Offen** | Nein |
| MAN-09 | Asset wiederherstellen | Hoch | DEV, TEST | Klärung, wie die Redaktion ein gelöschtes Asset wiederherstellt | **Offen** | Nein |

Ergebnisfelder je Test: **DEV:** Ergebnis / Datum / Tester. **TEST:** Ergebnis / Datum / Tester.

---

## MAN-01: Redaktionsarbeit (Rundgang)
- **Prio:** Hoch. **Umgebung:** Author DEV und TEST.
- **Benötigt:** – (Testbereich `/content/fhgtest` genügt).
- **Status:** **Bereit.**
- **Vorher-Stand nötig:** Teilweise: „wie vorher" ist ein Urteil. Ladezeiten vor dem TEST-Upgrade auf TEST notieren.
- **Hinweis DEV:** Der Publish-Agent auf DEV ist deaktiviert (Testplan Kapitel 12, Nr. 17). Schritt 3 (Veröffentlichen) ist auf DEV erst nach der Klärung aussagekräftig.
- **Ziel:** Die Redaktionsoberfläche verhält sich wie vorher.
- **Vorbedingung:** Anmeldung, Testbereich `/content/fhgtest`.
- **Schritte:**
  1. Neue Seite anlegen, Titel und Eigenschaften pflegen.
  2. Verschiedene Komponenten einfügen und befüllen (Text, Bild, Teaser).
  3. Vorschau öffnen, Seite veröffentlichen, auf Publish prüfen, Veröffentlichung zurücknehmen.
  4. Seite löschen.
- **Erwartet:** Alle Schritte gelingen ohne Fehlermeldung. Bedienung und Ladezeiten wirken wie vorher. Auffälligkeiten notieren.
- **Ergebnis DEV:** ____ **TEST:** ____ **Datum:** ____ **Tester:** ____

## MAN-02: Weitere Komponenten
- **Prio:** Mittel. **Umgebung:** Author und Publish DEV und TEST.
- **Benötigt:** – (Beispielseiten unter `/content/samples/de/components`).
- **Status:** **Bereit.** Die Auswahl der automatisierten Komponenten ist ein Vorschlag (Testplan Kapitel 12, Nr. 4).
- **Automatisiert:** Dialog (Reiter, Felder, Werte) von 43 Komponenten und Varianten, Darstellung auf Publish von 35 Seiten. Der Vorher-Stand der 16 zuletzt ergänzten liegt nur für TEST vor. Für die von Hand geprüften Komponenten (Text mit Asset, Linkliste) ist der Vorher-Stand vor dem TEST-Upgrade auf TEST zu erfassen, auf DEV ist er nach dem Upgrade nicht mehr verfügbar. Von Hand bleiben „Text mit Asset" (sein Dialog wechselt die Reiter je nach Auswahl) und die Linkliste als Ganzes (ihr Dialog ist hinter den Links schwer zu erreichen).
- **Vorher-Stand nötig:** Ja (Schritte 2 und 3).
- **Ziel:** Diese Komponenten funktionieren wie vorher.
- **Vorbedingung:** Beispielseiten `…/section/text-with-image`, `…/videos/dam` (Text mit Asset) und `…/section/linklist` (Linkliste).
- **Schritte:**
  1. Seite im Editor öffnen, Komponente anklicken, Dialog öffnen. Bei „Text mit Asset" einmal Bild und einmal Video wählen.
  2. Alle Reiter ansehen. Felder und Werte mit der alten Version vergleichen.
  3. Seite auf Publish ansehen und mit der alten Version vergleichen.
- **Erwartet:** Dialog öffnet, Reiter und Felder vollständig, Darstellung wie vorher.
- **Ergebnis DEV:** ____ **TEST:** ____ **Datum:** ____ **Tester:** ____
## MAN-03: Zweiter Desktop-Browser
- **Prio:** Niedrig. **Umgebung:** Author und Publish TEST.
- **Benötigt:** Firefox (Vorschlag, Testplan Kapitel 12, Nr. 7).
- **Status:** **Bereit.**
- **Automatisiert:** In Firefox laufen der Smoketest und die Bildvergleiche der Komponentenseiten, der echten Seiten und der Fehlerseite. Von Hand bleibt die Bedienung als Stichprobe.
- **Vorher-Stand nötig:** Ja (Schritte 2 und 3, Eindruck vor dem Upgrade notieren).
- **Ziel:** Wichtige Seiten und die Redaktionsoberfläche lassen sich auch in Firefox bedienen.
- **Vorbedingung:** Firefox in aktueller Version. Smartphones und Tablets sind nicht im Umfang.
- **Schritte:**
  1. Auf Publish Startseite, eine Inhaltsseite und eine Seite mit Formular öffnen.
  2. Navigation, Sprachwahl, Suche und Bilder bedienen.
  3. Auf Author eine Testseite unter `/content/fhgtest` öffnen und eine Komponente bearbeiten.
  4. Abweichungen mit Screenshot festhalten.
- **Erwartet:** Bedienung entspricht der alten Version im selben Browser.
- **Ergebnis TEST:** ____ **Datum:** ____ **Tester:** ____
## MAN-04: Formular, Funktion
- **Prio:** Sehr hoch. **Umgebung:** Publish TEST.
- **Benötigt:** Testbares Formular in TEST und eindeutig erkennbare Testdaten. Schritte 1 und 2 lösen Hinweise aus, Schritt 3 sendet ab und kann eine Mail auslösen (siehe MAN-05).
- **Status:** **Offen.** Testplan Kapitel 12, Nr. 1 und 3 (Fraunhofer). Test erst starten, wenn ein Testformular benannt ist.
- **Vorher-Stand nötig:** Nein.
- **Ziel:** Das Formular arbeitet wie vorher (ohne Mailnachweis).
- **Vorbedingung:** Testformular benannt. Eindeutig erkennbare Testdaten.
- **Schritte:**
  1. Formular leer absenden, Pflichtfeldhinweise prüfen.
  2. Ungültige Eingaben prüfen (z. B. falsche Mailadresse).
  3. Gültig ausfüllen und absenden.
  4. Danksagungsseite prüfen.
- **Erwartet:** Hinweise korrekt, Absenden gelingt, Danksagung erscheint.
- **Ergebnis TEST:** ____ **Datum:** ____ **Tester:** ____

## MAN-05: Formular, Mailversand
- **Prio:** Sehr hoch. **Umgebung:** TEST.
- **Benötigt:** Aktiver Mailversand in TEST, erreichbares Test-Postfach, Erwartung zu Absender, Betreff, Inhalt und Anhängen.
- **Status:** **Offen.** Testplan Kapitel 12, Nr. 1 (Fraunhofer, über den Tech Lead). Test erst starten, wenn geklärt.
- **Vorher-Stand nötig:** Nein.
- **Ziel:** Mail kommt korrekt an.
- **Vorbedingung:** Voraussetzungen geklärt, Testadresse eindeutig als Test erkennbar.
- **Schritte:**
  1. Formular aus MAN-04 mit Testadresse absenden.
  2. Eingang im Test-Postfach prüfen.
  3. Absender, Empfänger, Betreff, Inhalt und Anhänge prüfen.
- **Erwartet:** Mail kommt innerhalb weniger Minuten an und stimmt inhaltlich.
- **Ergebnis TEST:** ____ **Datum:** ____ **Tester:** ____

## MAN-06: Double Opt-in
- **Prio:** Sehr hoch. **Umgebung:** TEST.
- **Benötigt:** Formular oder Dienst mit Double Opt-in, Mail-Empfang, Ort des Anmeldestatus.
- **Status:** **Offen.** Testplan Kapitel 12, Nr. 2 (Fraunhofer). Test erst starten, wenn geklärt.
- **Vorher-Stand nötig:** Nein.
- **Ziel:** Anmeldung wird erst nach Bestätigung aktiv.
- **Vorbedingung:** Voraussetzungen geklärt, Testadresse eindeutig als Test erkennbar.
- **Schritte:**
  1. Anmeldung mit Testadresse absenden.
  2. Status prüfen: noch nicht bestätigt.
  3. Bestätigungsmail öffnen und Link klicken.
  4. Status prüfen: bestätigt.
- **Erwartet:** Bestätigungsmail kommt an, Link funktioniert, Status wechselt korrekt.
- **Ergebnis TEST:** ____ **Datum:** ____ **Tester:** ____

## MAN-07: Globale Suche und Suchindizes
- **Prio:** Mittel. **Umgebung:** Publish TEST (die Enterprise Search ist auf DEV nicht eingerichtet).
- **Benötigt:** – (Begriffe wie im automatisierten Test).
- **Status:** **Bereit.** Die Suchbegriffe sind ein Vorschlag (Testplan Kapitel 12, Nr. 6).
- **Automatisiert:** 12 Suchfälle (SEARCH-1, nur TEST): „Energie", „Quantencomputer", „Müller", „Wasserstoff", „Jahresbericht", „Datenschutz", „Künstliche Intelligenz" als Wortgruppe und mit mindestens einem Wort, „Energie" nur PDF, in allen Sprachen und ohne „Solar", „hydrogen" nur Englisch. Geprüft werden Trefferzahl, die ersten 10 Treffer und die Wartezeit. Von Hand bleiben das Eingabefeld der Startseite und die Vorschlagsliste beim Tippen.
- **Vorher-Stand nötig:** Ja (Schritte 1 und 2).
- **Ziel:** Die Suche lässt sich wie vorher über das Eingabefeld bedienen.
- **Vorbedingung:** Startseite `/content/zv/de` auf Publish TEST.
- **Schritte:**
  1. Auf der Startseite die Lupe öffnen und „Energ" tippen. Die Vorschläge mit der alten Version vergleichen.
  2. Einen Vorschlag wählen bzw. mit Enter suchen. Die Ergebnisseite öffnet sich mit Treffern.
- **Erwartet:** Vorschläge und Ergebnisseite wie vorher, keine spürbar längere Wartezeit.
- **Hinweis:** Technischen Nachweis der Suchindizes beim Tech Lead anfordern.
- **Ergebnis TEST:** ____ **Datum:** ____ **Tester:** ____
## MAN-08: Version vor dem Löschen
- **Prio:** Hoch. **Umgebung:** Author DEV und TEST.
- **Benötigt:** Klärung, ob vor dem Löschen eines Assets eine Version entstehen soll und wo sie sichtbar ist. Eigener Testordner in `/content/dam/fhgtest`, eigenes Testbild.
- **Status:** **Offen.** Testplan Kapitel 12, Nr. 13 (Tech Lead). In der Oberfläche zeigt die Timeline des Ordners nach dem Löschen keine Version, auch nicht mit Filter „Versionen". Test erst starten, wenn geklärt.
- **Vorher-Stand nötig:** Nein.
- **Ziel:** Vor dem Löschen eines Assets entsteht automatisch eine Version.
- **Schritte:**
  1. Eigenen Testordner anlegen, Testbild hochladen.
  2. Testbild löschen.
  3. Version an der geklärten Stelle prüfen.
  4. Testordner löschen.
- **Erwartet:** Die Version des gelöschten Bildes ist vorhanden.
- **Achtung:** Nur eigene Testobjekte löschen, vorher Auswahl prüfen.
- **Ergebnis DEV:** ____ **TEST:** ____ **Datum:** ____ **Tester:** ____

## MAN-09: Asset wiederherstellen
- **Prio:** Hoch. **Umgebung:** Author DEV und TEST.
- **Benötigt:** Klärung, wie die Redaktion ein gelöschtes Asset wiederherstellt. Eigener Testordner in `/content/dam/fhgtest`, eigenes Testbild.
- **Status:** **Offen.** Testplan Kapitel 12, Nr. 13 (Tech Lead). Die Assets-Konsole bietet keinen Weg an, „Baum wiederherstellen" gibt es nur für Seiten. Test erst starten, wenn geklärt.
- **Vorher-Stand nötig:** Nein.
- **Ziel:** Ein gelöschtes Asset ist wiederherstellbar.
- **Schritte:**
  1. Eigenen Testordner anlegen, Testbild hochladen.
  2. Testbild löschen.
  3. Testbild auf dem geklärten Weg wiederherstellen.
  4. Testordner löschen.
- **Erwartet:** Das Testbild ist mit Inhalt und Eigenschaften wieder da.
- **Achtung:** Nur eigene Testobjekte löschen, vorher Auswahl prüfen.
- **Ergebnis DEV:** ____ **TEST:** ____ **Datum:** ____ **Tester:** ____
