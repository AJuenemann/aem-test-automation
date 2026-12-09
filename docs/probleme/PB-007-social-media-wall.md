---
id: PB-007
titel: Social Media Wall: HTTP 500 auf DEV nach dem Upgrade (Java 21)
status: bestätigt
ursache: bestätigt
umgebung: alle
kategorie: Produktbefund
muster:
  - Abweichungen bei der Social Media Wall
  - Wall-Dienst antwortet mit HTTP 500
bestaetigt: 09.12.2026
zuletzt_gesehen: 09.12.2026
---

# PB-007 Social Media Wall: HTTP 500 auf DEV nach dem Upgrade (Java 21)

## Was ist das?
Der Dienst, der die Beiträge der Social Media Wall nachlädt, meldet auf DEV einen Serverfehler (HTTP 500). Vor dem Upgrade antwortete er ohne Fehler und ohne Inhalt.

## Warum?
Die neue Java-Version (21) sperrt einen Zugriff, den die Komponente der Wall braucht. Das ist ein Fehler in der Umgebung nach dem Upgrade, kein Fehler der Test-Suite.

## Umgang
- Betrieb der Umgebung: den Startparameter --add-opens=java.base/java.util.concurrent.atomic=ALL-UNNAMED setzen und die betroffenen Instanzen neu starten.
- Danach den Test WALL-1 auf DEV erneut laufen lassen und alle drei Seiten (IWS, IMTE, FEP) prüfen.
- Die Referenz (HTTP 200, 0 Byte) nicht anpassen.
- Liefert der Dienst danach Inhalt statt 0 Byte, bleibt der Test rot. Dann im Testteam entscheiden, ob die Referenz angepasst wird.
- Es gibt keinen manuellen Test und keine eigenen Accounts (Entscheidung vom 26.11.2026). Ob Beiträge dargestellt werden, ist damit nicht geprüft.

## Beobachtung
Der Test "Social Media Wall: Seiten und Dienst antworten wie vorher" (WALL-1) meldet "Abweichungen bei der Social Media Wall (6)": Der Wall-Dienst (`<Komponente>.items.html?offset=0`) antwortet auf DEV mit HTTP 500 statt 200 und liefert rund 34 KB (AEM-Fehlerseite) statt 0 Byte. Betroffen sind laut Lauf 299d7116 (08.12.2026, 12:01) drei Seiten: IWS (`/content/iws/de/newsundmedien/social-media-wall`), IMTE (`/content/imte/en/press-media`) und FEP (`/content/fep/en/press_media`). Je Seite zwei Abweichungen (HTTP-Status und Größe), zusammen 6. Rot auf DEV am 07.12.2026 (14:38) und am 08.12.2026 (10:05 und 12:01), bei einem lesenden Abruf der IWS-Seite am 09.12.2026 weiterhin HTTP 500. TEST war am 07.12.2026 (21:29) und am 08.12.2026 (08:03) grün. Ob TEST schon den neuen Stand hat, ist nicht geprüft.

## Ursache
Bestätigt durch das Defect-Ticket (Stand 09.12.2026): Die Social Media Wall liefert beim Nachladen der Einträge einen Serverfehler. Eine Sicherheitsbeschränkung der eingesetzten Java-Version verhindert, dass beim Aufbau der Daten ein interner Java-Baustein ausgelesen werden kann. Eigene Messung am 09.12.2026 (eine Seite, DEV-Publish, lesend) passt dazu: `Error reading 'socialItems' on type de.fraunhofer.cq.components.socialmediawall.SocialMediaWallComponent`, verursacht durch `java.lang.reflect.InaccessibleObjectException: … module java.base does not "opens java.util.concurrent.atomic" to unnamed module`. Das ist die Java-21-Kapselung (Fraunhofer-Code wird für Java 11 kompiliert, Laufzeit Java 21). Im Vorher-Stand (26.11.2026, Java 11) antwortete der Dienst auf DEV und TEST mit HTTP 200 und leerem Inhalt (0 Byte), weil keine Beiträge geliefert werden (Quelle nur Twitter/X, auch in der Produktion leer). Der Fehler nach dem Upgrade ist also ein Fehler im Code unter Java 21, nicht der Ausfall der Quelle. Dass dieselbe Komponente auf drei Seiten (IWS, IMTE, FEP) gleich fehlschlägt, passt zu einem gemeinsamen Code-Fehler und nicht zu einem Einzelfall.

## Beleg
Defect-Ticket (09.12.2026), Läufe `b14afcc5…` (07.12.2026), `24e210a0…` und `299d7116…` (08.12.2026; dort drei betroffene Seiten IWS, IMTE, FEP), `docs/TESTFAELLE.md` (WALL-1), `AGENTS.md` (Ausnahmen mit Freigabe).
