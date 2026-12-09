---
id: PB-008
titel: Bild-Renditionen auf DEV-Publish antworten mit HTTP 400
status: bestätigt
ursache: bestätigt
umgebung: dev
kategorie: Umgebung
muster:
  - HTTP 400: \S*\.img\.
  - \.img\.\S* HTTP 400
  - Bildabrufe vom eigenen Server fehlgeschlagen
bestaetigt: 09.12.2026
zuletzt_gesehen: 03.12.2026
---

# PB-008 Bild-Renditionen auf DEV-Publish antworten mit HTTP 400

## Beobachtung
Auf DEV-Publish antworten Bild-Renditionen wie `…/image.img.2col.large.jpg/…` mit HTTP 400 ("Unsupported dimensions requested"), auf TEST mit 200. Die Bilder fehlen auf den Seiten. Das erklärt Layout-Abweichungen in Bildvergleichen (Teaser, Messe, Slider klein, Startseite) und IMG-1. Messung 03.12.2026 auf DEV: Startseite 17-mal, Teaser 11-mal, Slider klein 7-mal, Presse 5-mal, Messe 2-mal.

## Ursache
Laut direkter Auskunft aus dem Betrieb (Stand 09.12.2026): Die Konfigurations-Properties für die Renditiongrößen werden nicht korrekt initialisiert. Eine eigene Prüfung am System steht noch aus.

## Umgang
Kein Fehler der Seiteninhalte und nicht durch Baselines zu beheben: Baselines nicht anpassen, Abweichungen nicht als Layoutfehler einordnen. Die Behebung liegt im Betrieb (Konfiguration der Renditiongrößen auf DEV-Publish), ein Stand dazu ist nicht bekannt. Die Auswertung nennt fehlende Bilder über `failed-requests.json`. Erst wenn die Konfiguration behoben ist, sind die betroffenen Bildvergleiche auf DEV aussagekräftig.

## Beleg
Auskunft aus dem Betrieb (09.12.2026), `AGENTS.md` (Fehlerhafte Bildabrufe, Bildregel und Karussell, später erneut prüfen), Lauf `6f4e8f6f…` (DEV, 01.12.2026), `docs/TESTFAELLE.md` (Bildabrufe).
