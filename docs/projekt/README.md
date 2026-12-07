# Projektdokumente für Fraunhofer: Aufbau und Erzeugung

Gilt für Testplan, Manuelle Testfälle und Automatisierte Testfälle. Ergänzt die Regeln in `.kiro/steering/arbeitsweise.md`
(Abschnitt „Projektdokumente für Fraunhofer“).

## Dokumente und Ablage

| Dokument            | Datei (Quelle im Projektordner)                      | Zweck                                                     |
| ------------------- | ---------------------------------------------------- | --------------------------------------------------------- |
| Testplan            | `Testplan_AEM-6.5-LTS-Migration.md`                  | Was, wie, wo und mit welchen Grenzen getestet wird        |
| Manuelle Testfälle  | `Manuelle-Testfaelle_AEM-6.5-LTS-Migration.md`       | Schritte der manuellen Tests (MAN-01 bis MAN-09)          |
| Automatisierte Testfälle | `Automatisierte-Testfaelle_AEM-6.5-LTS-Migration.md` | Alle automatisierten Testfälle und ihr Stand je Umgebung |

- Die Quelle liegt im Projektordner, eine Ebene über dem Repo. Die Kopien in `docs/projekt/` werden nach jeder Änderung
  nachgezogen (`cp`), nie umgekehrt.
- PDFs liegen neben den Quellen im Projektordner.
- Die Testfälle selbst (Schritte, Selektoren, Grenzen) stehen nicht hier, sondern in `docs/TESTFAELLE.md`. Die drei
  Dokumente verweisen nur darauf.

## Aufbau des Testplans

Kopf: Tabelle ohne Kopfzeile mit Projekt, Dokument (mit Version), Stand, Erstellt von, Adressaten, Zugehöriges Dokument.
Danach die Kapitel in dieser Reihenfolge:

1. Zusammenfassung: Ziel, Vorgehen in drei Sätzen, Stand der Vorbereitung (Tabelle), wichtigste offene Punkte, Zeitplan
2. Ausgangslage und Ziel: Was ändert sich, betroffene Funktionen, Was heißt „erfolgreich“
3. Teststrategie: Grundsätze, Teststufen, Abdeckung der Stufen Basisfunktionen und Komponenten, Zusammenspiel von
   automatisiert und manuell
4. Testumfang: 4.1 Prioritäten und Abdeckung, 4.2 Nicht im Umfang
5. Manuelle Tests: 5.1 Lücken der Automatisierung, 5.2 Offene Themen, 5.3 Betroffene Funktionen mit Anpassungen im Code,
   5.4 Wichtiger Hinweis
6. Testumgebungen und Testdaten
7. Bestehens- und Abbruchkriterien
8. Fehlerbehandlung und Berichtswesen
9. Rollen und Verantwortlichkeiten
10. Zeitplan
11. Risiken
12. Offene Punkte (nummeriert, Verweise aus anderen Kapiteln als „Kapitel 12, Nr. x“)

Inhaltliche Regeln:

- Der Testplan beschreibt Plan, Umfang und Grenzen. Ergebnisse je Testfall und Umgebung gehören in die Automatisierten Testfälle.
- Tabellen und Aufzählungen statt langer Absätze. Technik nur, soweit Fraunhofer sie für die Abstimmung braucht.
- Zahlen (Anzahl Testfälle, Komponenten, Suchfälle) in Testplan, Automatisierten Testfällen und `AGENTS.md` müssen übereinstimmen.

## Aufbau der Manuellen Testfälle

Titel, eine Zeile mit Zweck, Version, Stand und „Entwurf“. Danach:

1. Hinweise zur Durchführung (Reihenfolge, Vergleich mit dem Vorher-Stand, Testbereiche, Fehler, Ergebnis, Bedeutung von
   „Benötigt“, „Status“ und „Vorher-Stand nötig“)
2. Übersicht: Tabelle mit ID, Bereich, Prio, Umgebung, Benötigt, Status, Vorher-Stand nötig
3. Ein Abschnitt je Test `## MAN-xx: Titel` mit den Feldern Prio und Umgebung, Benötigt, Status, Vorher-Stand nötig, Ziel,
   Vorbedingung, Schritte (nummeriert), Erwartet, Ergebnis (je DEV und TEST mit Datum und Tester)

Die Nummerierung MAN-01 bis MAN-09 bleibt bis zum Teststart lückenlos.

## Aufbau der Automatisierten Testfälle

Kopf wie beim Testplan, danach: Überblick (Umgebungen, Grundlage der Läufe, Legende), Tabelle „Tests und Stand“ mit
Bereich, Testfall, Anzahl, Stand TEST und Stand DEV (Summe in der letzten Zeile), Firefox-Stichprobe, Liste der
Komponenten mit Dialogtest.

## Schreibregeln

- Deutsch, kurze Sätze, gleiche Begriffe wie im Cockpit und in `TESTFAELLE.md` (Smoketest, AEM-Basisfunktionen,
  Komponenten, Integration, Regression).
- Bis zur Übergabe an Fraunhofer nur der aktuelle Stand: keine „Neu“-, „entfällt“- oder „ersetzt“-Vermerke, nichts
  Entfallenes erwähnen. Nach der Übergabe Änderungen klar kennzeichnen.
- Vor jeder Datumsangabe `date` ausführen.

## Version und Dateiname

- Die Version steht im Kopf von Testplan, Manuellen Testfällen und Automatisierten Testfällen („Version 0.9“).
- Hochgezählt wird erst, wenn ein Stand verschickt wurde und sich der Inhalt danach ändert. Solange eine Version nicht
  verschickt ist, bleibt ihre Nummer, nur der Stand im Kopf und das Datum im PDF-Namen ändern sich.
- PDF-Name: `<Dokument>_v<Version>_<JJJJMMTT>.pdf`, zum Beispiel `Testplan_AEM-6.5-LTS-Migration_v0.9_20261207.pdf`.
- Verschickte PDFs nie überschreiben oder löschen. Ein nicht verschicktes PDF darf durch eine neue Fassung ersetzt werden.
- Verschickt sind: Testplan v0.8 und Manuelle Testfälle v0.5 (beide 02.12.2026).

## PDF erzeugen

Im Ordner `aem-test-automation`:

```sh
node docs/projekt/build-pdf.mjs "<Quelle>.md" "<Ziel>.pdf" [Titel]
```

Beispiel:

```sh
node docs/projekt/build-pdf.mjs "../Testplan_AEM-6.5-LTS-Migration.md" "../Testplan_AEM-6.5-LTS-Migration_v0.9_20261207.pdf" Testplan
```

Das Skript wandelt Markdown mit `marked@18.4.0` (GitHub-Tabellen, fest gepinnt) nach HTML und druckt es mit Chromium
(Playwright) nach PDF. Das Layout steht in `docs/projekt/pdf.css`. Die Werte sind vom verschickten Testplan v0.8 abgelesen:

| Eigenschaft            | Wert                                                                 |
| ---------------------- | -------------------------------------------------------------------- |
| Seite                  | Letter, Ränder rundum 10 mm                                          |
| Schrift                | Helvetica, Text 10 pt, Zeilenhöhe 1,4, Farbe `#222222`               |
| Überschriften          | H1 20 pt, H2 15 pt (Linie `#ccc` darunter, 3 px Abstand, 22 px davor), H3 12 pt |
| Tabellen               | 8,5 pt, Rahmen `#bbb`, Zellen 3 px oben/unten und 5 px links/rechts, Kopf `#eee`, Zeilen nicht über Seiten teilen |
| Trennlinie (`---`)     | `#ccc`, 8 px Abstand                                                 |
| Code                   | Menlo 9 pt, Hintergrund `#f3f3f3`, 2 px Innenabstand seitlich        |

Prüfung, wenn am Layout etwas geändert wird: den Stand von v0.8 aus Git holen
(`git show 336b7b2:docs/projekt/Testplan_AEM-6.5-LTS-Migration.md`), mit dem Skript neu drucken und gegen das verschickte
PDF vergleichen. Erwartet sind 13 Seiten und gleiche Positionen aller Texte. Für die Manuellen Testfälle v0.5
(`git show 336b7b2:docs/projekt/Manuelle-Testfaelle_AEM-6.5-LTS-Migration.md`) sind es 5 Seiten. Beide Vergleiche
waren am 07.12.2026 deckungsgleich.

## Ablauf bei einer Änderung

1. Quelle im Projektordner ändern, Stand im Kopf auf das heutige Datum setzen (`date`).
2. Version prüfen (siehe oben), bei Bedarf hochzählen.
3. Kopie nach `docs/projekt/` ziehen.
4. PDF mit dem Skript erzeugen, Seitenzahl und ein paar Seiten ansehen.
5. Zahlen gegen `AGENTS.md` und `TESTFAELLE.md` abgleichen, Testfall-Änderungen in `TESTFAELLE.md` nachführen.
