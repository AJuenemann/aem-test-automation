# Problem-Sammlung

Bekannte Fehler und Probleme der AEM-Testsuite mit bestätigter Ursache. Ziel: Wiederkehrendes schnell und günstig eingrenzen,
statt jedes Mal bei null zu analysieren. Die Sammlung ist intern und gehört nicht in die Fraunhofer-Dokumente (`docs/projekt/`).

## Wer liest, wer schreibt

Kiro im Chat und das Cockpit (Testlotse, Fehleranalyse, KI-Analyse, Bericht) arbeiten nach denselben Regeln. Ein Agent schreibt nie selbst.

- **Lesen und zuordnen:** Kiro liest `INDEX.md` und bei einem Treffer den Eintrag (Steering `.kiro/steering/problem-sammlung.md`). Im Cockpit tun das
  Testlotse und Intensiv-Analyse mit den Werkzeugen `list_known_issues` und `get_known_issue`, die Einzel-KI mit einem Katalog im Prompt. Dazu zeigt die
  Fehleranalyse bekannte Probleme zu jedem Test lokal an (Muster und Testtitel), im Bericht und im Prompt.
- **Gegen den Ist-Stand prüfen:** Treffer sind Hypothesen. Kiro prüft mit Läufen und lesenden Abrufen; der Testlotse mit `get_run_evidence` (Verlauf, Bildabrufe)
  und `probe_url` (ein lesender Abruf auf der Publish-Adresse von DEV oder TEST).
- **Schreiben nur nach deinem OK:** Kiro schlägt vor und schreibt nach deiner Bestätigung. Im Cockpit schlägt der Testlotse per Karte vor (neu oder Änderung),
  die Einzel-KI nur neue Einträge als `entwurf`. Geschrieben wird erst durch deinen Klick auf der Karte; der Server prüft Format, Geheimnisse und Duplikate.
  Einen Entwurf hebst du später mit einer Änderung im Testlotsen auf `bestätigt`.

Für Manager, Redakteure und QA ohne technischen Hintergrund: `Problem-Sammlung_Kurzanleitung.md`.

## Aufbau eines Eintrags

Jeder Eintrag hat dieselben sechs Abschnitte (Pflicht, der Prüftest und das Cockpit verlangen sie):

1. `## Was ist das?` und 2. `## Warum?`: kurz und in einfacher Sprache für Manager und Redakteure. Beides steht im Cockpit direkt am Test.
3. `## Umgang`: eine Aufzählung mit `- ` (ein knapper Schritt je Punkt). Sie erscheint als "Was ist zu tun?".
4. `## Beobachtung`, 5. `## Ursache`, 6. `## Beleg`: das Detail. Es erscheint im Cockpit beim Aufklappen des vollständigen Eintrags.

## Neuen Eintrag anlegen

1. Duplikate prüfen (`INDEX.md`). Gibt es den Fall, den Eintrag aktualisieren (`zuletzt_gesehen`, Muster, Beleg).
2. `_VORLAGE.md` kopieren nach `PB-xxx-<kurzname>.md` (nächste freie ID). Datum per `date`.
3. Zeile in `INDEX.md` ergänzen (`[PB-xxx](PB-xxx-<kurzname>.md)`, Titel, Kategorie, Umgebung, Status).
4. `npm run test:unit` ausführen (prüft Format, Index und Geheimnisse).

## Pflege

- Veraltetes nicht löschen: `status: veraltet` setzen und im Text begründen (zum Beispiel nach einem Upgrade).
- `status: entwurf` und `veraltet` gleicht das Cockpit nicht ab.
- `muster` sind Regex (ohne Groß-/Kleinschreibung) gegen Signatur und Fehlermeldung. Lieber spezifisch als breit: ein zu breites
  Muster zeigt den Hinweis an Tests, zu denen er nicht passt.
- Keine Zugangsdaten, Tokens oder Pfade mit Benutzernamen. Meldungen kürzen.
- Keine Namen von Personen oder Dienstleistern (auch nicht als Kürzel, z. B. JET) und keine "Kollegen"; Rollen wie "Nutzer" oder "Anwender" sind erlaubt. Quellen neutral nennen ("Defect-Ticket", "Lauf <ID>", "Auskunft aus dem Betrieb"). Das Cockpit und der Prüftest lehnen solche Einträge ab.
- Wächst die Sammlung über etwa 50 Einträge, den Index nach Kategorie in mehrere Dateien teilen.
