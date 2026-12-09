---
id: PB-011
titel: Jahreswechsel 2027: Footer "© 2026" und Messen-Liste ändern sich
status: entwurf
ursache: vermutet
umgebung: alle
kategorie: Layout
tests:
  - Messen
bestaetigt: 09.12.2026
zuletzt_gesehen: 09.12.2026
---

# PB-011 Jahreswechsel 2027: Footer "© 2026" und Messen-Liste ändern sich

## Was ist das?
Prognose, noch nicht aufgetreten: Ab 01.01.2027 ändert sich der Fußbereich (© 2027), und die Messen-Liste zeigt nur noch kommende Messen. Bildvergleiche können dadurch rot werden.

## Warum?
Das Jahr im Fußbereich steckt in jeder Ganzseiten-Baseline, und die Messen-Liste ist ein Teil der Seite, der sich von selbst ändert.

## Umgang
- Am ersten Lauf 2027 prüfen, ob Seiten wegen des Fußbereichs rot werden.
- Gegebenenfalls den Streifen des Fußbereichs ausnehmen oder die Baselines mit Freigabe erneuern.
- Prüfen, ob die Messen-Liste leer sein soll, und die Detailseiten (BAU 2027, AI4Surfaces 2027) nach dem Termin ansehen.
- Nach dem Jahreswechsel den Status auf bestätigt setzen oder den Eintrag als veraltet markieren.

## Beobachtung
Prognose, noch nicht aufgetreten. Ab 01.01.2027 steht im Footer "© 2027" statt "© 2026". Die Messen-Liste zeigt nur künftige Messen (BAU 11. bis 15.01.2027, E-world 16. bis 18.02.2027), danach ändert sie sich oder ist leer.

## Ursache
Der Footer-Streifen steckt in jeder Ganzseiten-Baseline. Mit der Toleranz von 300 Pixeln (seit 03.12.2026) kann das reichen, Seiten rot werden zu lassen. Die Messen-Liste ist ein dynamischer Teil (`minItems: 0`, der Test warnt dann nur).

## Beleg
`AGENTS.md` (Fällig zum Jahreswechsel 2027), Stand 03.12.2026.
