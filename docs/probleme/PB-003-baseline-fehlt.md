---
id: PB-003
titel: Fehlende Baseline: Test rot mit "A snapshot doesn't exist"
status: bestätigt
ursache: bestätigt
umgebung: alle
kategorie: fehlende Baseline
muster:
  - A snapshot doesn't exist
bestaetigt: 09.12.2026
zuletzt_gesehen: 10.12.2026
---

# PB-003 Fehlende Baseline: Test rot mit "A snapshot doesn't exist"

## Was ist das?
Ein Bildvergleich ist rot, weil keine Referenzaufnahme (Baseline) für diese Seite und Umgebung existiert. Es wurde nichts verglichen.

## Warum?
Es gibt für diese Seite keine Aufnahme aus der Zeit vor dem Upgrade. Seit 04.12.2026 legt das System nie still eine neue an, damit der Vorher-Stand der Migration nicht verloren geht.

## Umgang
- Die Baseline nicht neu erzeugen, auch nicht auf Bitten.
- Prüfen, ob es einen Vorher-Stand gibt: Git-Tag vorher-stand-dev-20261126 bzw. vorher-stand-test-20261130 oder die TEST-Baselines (BASELINE_FROM=test).
- Fehlt er, wird im Testteam ausdrücklich entschieden, ob eine Baseline aus dem Nach-Stand entsteht (so am 07.12.2026 für fünf DEV-Seiten geschehen).

- Firefox: Die Firefox-Baselines liegen getrennt unter `tests/__snapshots__/<umgebung>/firefox/`. Das Neusetzen der Chrome-Baselines (Cockpit „Baselines aktualisieren“, `npm run baseline:visual`) startet das Projekt `firefox` nicht und ändert sie nie. Fehlen sie für eine Umgebung ganz (DEV), sind alle Firefox-Bildvergleiche rot. Mit Freigabe nur die fehlenden anlegen: `AEM_ENV=dev FIREFOX_BASELINES=1 SMOKE_GATE=0 npx playwright test --project=setup --project=firefox --update-snapshots=missing`, in Terminal.app (Firefox startet nicht aus Kiro). Ein Vergleichslauf mit `--update-snapshots=none` prüft das Ergebnis.
## Beobachtung
Ein Bildvergleich ist rot mit "A snapshot doesn't exist at …". Es gibt unter `tests/__snapshots__/<umgebung>/` keine Baseline für diese Seite und Umgebung. Zum Beispiel auf DEV `link`, `teasermixed`, `teaseroverview` (01.12. und 04.12.2026).

Firefox auf DEV (10.12.2026): 45 von 57 Tests rot (35 „Gerenderte Seite“, 9 echte Seiten, Fehlerseite 404), weil `dev/firefox/` fehlte. Mit Freigabe am 10.12.2026 aus dem Nach-Stand angelegt, gegen die Chrome-Baselines von DEV (Fußbereich ohne Xing, neue Social-Links) vereinbar.
## Ursache
Seit 04.12.2026 setzt `playwright.config.ts` `updateSnapshots: 'none'`. Vorher legte jeder normale Lauf fehlende Baselines still aus der aktuellen Aufnahme an, nach dem Upgrade also aus dem Nach-Stand. Ein roter Test ist hier gewollt: Der Vorher-Stand bleibt geschützt.

## Beleg
`AGENTS.md` (AEM-Umgebungen, Baselines entstehen nie still), `docs/TESTFAELLE.md` (COMP-VIS), Unit-Test `snapshot-default.spec.ts`.
