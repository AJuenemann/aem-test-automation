---
id: PB-005
titel: Filterseite ohne Treffer: Tags fehlen oder sind nicht veröffentlicht
status: bestätigt
ursache: bestätigt
umgebung: alle
kategorie: Funktion
muster:
  - 0 Treffer auf der Filterseite
bestaetigt: 09.12.2026
zuletzt_gesehen: 17.11.2026
---

# PB-005 Filterseite ohne Treffer: Tags fehlen oder sind nicht veröffentlicht

## Was ist das?
Die Filterseite der Samples zeigt keine Treffer. Der Test "Filterseite liefert getaggte Treffer" meldet "0 Treffer auf der Filterseite".

## Warum?
Die Samples-Seiten haben keine Tags, oder die Tags sind nicht veröffentlicht. Am 17.11.2026 fehlten sie auf TEST im Author.

## Umgang
- Im Author prüfen, ob die Samples-Seiten Tags (cq:tags) tragen.
- Prüfen, ob die Tags unter /etc/tags/Samples veröffentlicht sind.
- Der Smoketest SMOKE-11 (Tag-Verwaltung) zeigt fehlende Tags vorab.
- Normal sind auf DEV und TEST je 7 Treffer.

## Beobachtung
Der Test "Filterseite liefert getaggte Treffer" (TAG-1) meldet "0 Treffer auf der Filterseite". Normal sind auf DEV und TEST je 7 Treffer. Der Bildvergleich COMP-VIS-10 zeigt so etwas nur als Bildabweichung.

## Ursache
Bestätigt am 17.11.2026 auf TEST: Die Tags im Author fehlten. Die Filterseite der Samples fragt `Samples:tag1/tag2` ab, die Kategorien liegen unter `categories/samples`.

## Beleg
`docs/TEST-tags-wiederhergestellt-20261117.md`, `docs/DEV-tags-analyse-20261118.md`, `docs/TESTFAELLE.md` (TAG-1).
