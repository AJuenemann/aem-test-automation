---
id: PB-000
titel: Kurzer Titel in einem Satz
status: entwurf
ursache: vermutet
umgebung: alle
kategorie: Funktion
muster:
  - Regex gegen Fehlermeldung oder Signatur
tests:
  - Fragment des Testtitels
bestaetigt: TT.MM.JJJJ
zuletzt_gesehen: TT.MM.JJJJ
---

# PB-000 Kurzer Titel

Kopf: `status` = `bestätigt` | `entwurf` | `veraltet`. `ursache` = `bestätigt` | `vermutet`.
`umgebung` = `dev` | `test` | `alle`. `kategorie` = Layout | Umgebung | Rauschen | fehlende Baseline | Funktion | Produktbefund.
`muster` sind Regex (Groß-/Kleinschreibung egal) gegen Signatur, Meldung, Detail und fehlerhafte Bildabrufe (`<Pfad> HTTP <Status>`), roh ohne Anführungszeichen.
`tests` sind Fragmente des Testtitels (ganze Wörter, Testfall-IDs wie OVL-6 stehen meist nicht im Titel). Mindestens `muster` oder `tests` ist nötig. Sind beide angegeben, müssen beide zum Test passen (Cockpit).
Daten im Format TT.MM.JJJJ (vorher `date` ausführen). Das Cockpit gleicht nur `bestätigt` ab.

## Beobachtung
Was zeigt sich? Meldung, betroffene Tests, Umgebung, AEM-Stand.

## Ursache
Was ist die Ursache? Bestätigt oder vermutet, und woran erkennbar.

## Umgang
Was tun? Lösung, Workaround oder "kein Befund der Migration".

## Beleg
Lauf-ID, Datei in `docs/`, Datum. Keine Zugangsdaten, Tokens oder Pfade mit Benutzernamen. Keine Namen von Personen oder Dienstleistern (auch nicht als Kürzel, z. B. JET) und keine "Kollegen"; Rollen wie "Nutzer" oder "Anwender" sind erlaubt. Quellen neutral nennen ("Defect-Ticket", "Lauf <ID>", "Auskunft aus dem Betrieb").
