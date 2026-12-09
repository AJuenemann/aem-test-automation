# Problem-Sammlung: Kurzanleitung für Manager, Redakteure und QA

Stand: 09.12.2026

## Was ist das?

Ein Nachschlagewerk für Probleme, die bei den automatischen Tests der AEM-Migration schon einmal aufgetreten sind. Zu jedem Problem steht dort:

- was man sieht,
- woran es liegt,
- was zu tun ist,
- woher die Information stammt.

Beispiele: "Die Social Media Wall liefert nach dem Upgrade einen Serverfehler." Oder: "Bilder fehlen auf DEV, weil die Bildgrößen nicht richtig eingestellt sind."

## Wozu dient sie?

Ohne die Sammlung beginnt die Suche nach der Ursache bei jedem roten Test von vorn. Mit ihr erkennt das Cockpit: "Das kennen wir schon." Das spart Zeit. Es verhindert außerdem, dass ein bekanntes Umgebungsproblem als neuer Fehler der Website gemeldet wird.

## Wo sehe ich sie?

| Ort im Cockpit | Was du siehst |
|---|---|
| Fehleranalyse | Bei einem roten Test steht eine Zeile "PB-007 Bekanntes Problem: …" mit dem Titel und "Ursache bestätigt" oder "vermutet". Ein Klick auf "Anzeigen" öffnet "Was ist das?", "Warum?" und "Was ist zu tun?" als Liste, dazu Kategorie, Umgebung und "zuletzt gesehen". Der vollständige Eintrag klappt mit einem zweiten Klick auf. Das erscheint ohne KI und ohne Kosten. |
| Bericht (Download) | Die bekannten Probleme stehen unter den betroffenen Tests. |
| KI-Analyse und Testlotse | Die KI nutzt die Sammlung und schreibt "Bekannt: PB-007". Sie sagt dazu, was ihre Prüfung ergeben hat. |

## Wie verlässlich ist ein Hinweis?

Ein Hinweis ist ein Hinweis, kein Beweis. Er sagt: Dieser Fehler ähnelt einem bekannten Fall. Ob das heute noch stimmt, muss geprüft werden. Der Testlotse macht das mit den letzten Läufen oder mit einem lesenden Abruf der betroffenen Seite.

Diese Kennzeichnungen helfen dir:

- **Ursache vermutet:** Die Ursache ist noch nicht bestätigt.
- **Entwurf:** Der Eintrag ist noch nicht freigegeben. Das Cockpit zeigt ihn nicht an.
- **Veraltet:** Der Fall galt einmal, aber nicht mehr (zum Beispiel nach einem Upgrade).

## Wie kommt etwas in die Sammlung?

Die Sammlung wächst nur mit deiner Zustimmung.

1. Die KI erkennt ein Problem, das noch fehlt, und schlägt einen Eintrag vor.
2. Du siehst eine Karte mit dem fertigen Text.
3. Ein Klick auf **In die Sammlung aufnehmen** speichert den Eintrag. **Verwerfen** speichert nichts.

Wichtig:

- Die KI schreibt nie selbst. Sie schlägt nur vor.
- Ein Vorschlag aus der Einzel-Auswertung wird immer als **Entwurf** gespeichert. Einen bestätigten Eintrag gibt es erst, wenn du im Testlotsen eine Änderung vorschlagen lässt und bestätigst.
- Das System lehnt Einträge ab, die Zugangsdaten oder Pfade mit Benutzernamen enthalten, oder die einem bestehenden Eintrag zu ähnlich sind. Bei Ähnlichkeit wird der bestehende Eintrag geändert, statt einen doppelten anzulegen.

## Was mache ich bei einem Hinweis?

1. Lies den Titel und den Satz "Umgang".
2. Prüfe, ob der Hinweis zum Fehler passt (Umgebung, Zeitpunkt, Meldung).
3. Wenn ja, handle nach dem Umgang. Das kann heißen: "Kein Befund der Migration", "JET melden" oder "nicht neu erzeugen".
4. Wenn nein, melde es im Testlotsen. Die KI kann dann eine Änderung vorschlagen.

## Was die Sammlung nicht kann

- Sie erkennt nur beschriebene Fälle. Ein ganz neuer Fehler bekommt keinen Hinweis, bis jemand ihn aufnimmt.
- Sie ändert nichts an Tests, Baselines oder der Website.
- Sie ersetzt keine Entscheidung. Ob etwas ein echter Fehler der Migration ist, entscheiden Menschen.
- Manche Einträge sind breit gefasst. PB-002 (Baum wiederherstellen) und PB-010 (Newsroom) erscheinen bei jedem Fehlschlag dieser Tests. Prüfe dort, ob die Ursache wirklich dieselbe ist.

## Wo liegt sie, wer pflegt sie?

Als Textdateien im Ordner `docs/probleme` des Projekts. `INDEX.md` listet alle Einträge, die Datei `README.md` beschreibt die Pflege. Aktuell sind es 11 Einträge. Gepflegt wird die Sammlung durch das Testteam, jede Änderung nur nach Bestätigung.

Diese Anleitung ist ein internes Arbeitsdokument und gehört nicht zu den Unterlagen für Fraunhofer.
