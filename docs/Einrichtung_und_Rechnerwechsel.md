# Einrichtung und Rechnerwechsel

Stand: 09.12.2026 · Gepflegt bei jeder Änderung, die in Kapitel 7 genannt ist.

Ziel: Auf einem anderen Rechner (Rechnerwechsel, Übergabe) liefert die Testsuite mit dem Cockpit dieselben Ergebnisse in derselben Qualität. Dieses
Dokument sagt, was dafür nötig ist, was nicht im Repository liegt und wie man das prüft.

## 1. Zwei Stufen

| Stufe | Umfang | Was dafür gebraucht wird |
|---|---|---|
| **Basis** | Testsuite, Cockpit mit Fehleranalyse und Problem-Sammlung, Bildvergleiche, Berichte | Repository, Node, Browser, Zugangsdaten (`.env`) |
| **KI-gestützt** | zusätzlich Testlotse, Intensiv-Analyse, KI-Analyse, Arbeit mit Kiro | KI-Programm (Kiro CLI) mit Anmeldung, Projektordner mit `.kiro/` |

Die Basis läuft ohne KI. Die KI ist ergänzend und braucht eigene Einrichtung (Kapitel 4, Schritt 7 bis 10).

## 2. Was wo liegt

| Ort | Inhalt | In Git? | Auf dem neuen Rechner |
|---|---|---|---|
| Repository `aem-test-automation/` | Tests, Cockpit, Baselines (`tests/__snapshots__/`), Referenzen (`fixtures/references/`), Problem-Sammlung (`docs/probleme/`), `docs/`, `package-lock.json`, `.env.example` | ja (`origin`, alle Branches und die Tags `vorher-stand-*`) | `git clone`, danach `git fetch --tags` |
| `aem-test-automation/.env` | Zugangsdaten, Adressen, Einstellungen der KI-Analyse (`ANALYSIS_*`) | **nein** (geheim, `.gitignore`) | neu aus `.env.example` anlegen oder sicher übertragen |
| Projektordner über dem Repo (`AEM 6.5 LTS Migration/`) | Projektdokumente (Testplan, Testfälle, Übergabedokumente, **verschickte PDFs**), `.kiro/steering/`, `.kiro/settings/mcp.json`, `.kiro/specs/` | **nein** (nur in der iCloud-Ablage) | kopieren (Kapitel 4, Schritt 7) |
| `~/.kiro/` (persönlich) | globale Skills, globale MCP-Datei, Anmeldung am KI-Programm | nein | neu einrichten |
| `aem-test-automation/cockpit/runs/` | Lauf-Historie, gespeicherte KI-Auswertungen, Berichte, Spuren (zuletzt ca. 3,8 GB) | nein (`.gitignore`) | optional kopieren (Kapitel 9) |
| `node_modules/`, `test-results/`, `playwright-report/`, `playwright/.auth/` | erzeugt | nein | nicht kopieren, neu erzeugen |

Die Projektdokumente und besonders **bereits verschickte PDFs** haben nur diese eine Ablage. Sie nie überschreiben oder löschen (Regel in
`.kiro/steering/arbeitsweise.md`).

## 3. Voraussetzungen

Erprobt mit diesen Versionen (Stand 09.12.2026):

| Baustein | Version | Hinweis |
|---|---|---|
| macOS | 27.2.1 | Baselines sind unter macOS erzeugt (Kapitel 6) |
| Node.js | v25.9.0 | Die README nennt "20+". Mit v25 ist alles gelaufen, andere Versionen sind nicht geprüft |
| Playwright | 1.65.0 | festgelegt durch `package-lock.json`, bestimmt auch die Browser-Versionen |
| Browser | Chromium (Standard), Firefox (nur Bildvergleiche FF-1, FF-2) | `npx playwright install chromium firefox` |
| Kiro CLI | 3.10.0 | nur für die KI-Stufe. Muss angemeldet sein |
| Zugang | Netz zu den Author- und Publish-Adressen von DEV und TEST | die Adressen stehen in `.env.example` und `cockpit/environments.json` |
| AEM-Konto | Schreibrechte in den Spielwiesen `/content/fhgtest`, `/content/businesscards/fhgtest`, `/content/dam/fhgtest` | laut `.env.example` ein lokaler Admin-Login je Umgebung. Das Passwort geht nur in `.env` |

## 4. Einrichtung auf einem neuen Rechner

1. **Node.js** in der oben genannten Version installieren.
2. **Repository holen:** `git clone https://github.com/AJuenemann/aem-test-automation`, im Ordner `git fetch --tags`.
3. **Abhängigkeiten:** `npm ci` (nicht `npm install`, sonst weichen Versionen ab).
4. **Browser:** `npx playwright install chromium firefox`.
5. **Zugangsdaten:** `cp .env.example .env`, Werte eintragen (`AEM_USER`, `AEM_PASSWORD`, Adressen, `AEM_ENV`). Beschreibung der Variablen: `README.md`, Abschnitt "Umgebungsvariablen".
6. **Erste Prüfung der Basis:** Kapitel 5, Teil A.
7. **Projektordner übernehmen** (nur für die KI-Stufe und die Projektdokumente): den Ordner über dem Repo mit `.kiro/` und den Dokumenten kopieren, das Repo
   `aem-test-automation/` bleibt darin liegen. Die Vorgaben der Zusammenarbeit stehen in `.kiro/steering/` (`arbeitsweise`, `aem-testsuite-agent`,
   `problem-sammlung`, `caveman-ponytail`).
8. **MCP-Anbindung anpassen:** `.kiro/settings/mcp.json` enthält **absolute Pfade** zum Projekt (`…/node_modules/.bin/tsx` und die Datei `cockpit/agent/mcp.ts`).
   Auf die neuen Pfade ändern. Danach den Server im Kiro-Panel neu verbinden. `AEM_AGENT_WRITE` nicht auf `1` setzen, außer es ist gewollt.
9. **Globale Einstellungen** (`~/.kiro/`): Skills und Regeln aus dem alten Rechner übernehmen oder neu anlegen. Kiro CLI installieren und anmelden.
10. **KI-Programm im Cockpit wählen:** Cockpit starten, Einstellungen, Abschnitt "Künstliche Intelligenz". Die Einwilligung für den Datenabfluss gilt je Einrichtung (sie steht als `ANALYSIS_CONSENT_*` in `.env`) und wird auf dem neuen Rechner neu erteilt.
11. **Cockpit starten:** `npm run cockpit` **in Terminal.app** (nicht im Terminal von Kiro). Firefox-Läufe starten nur so. Adresse: `http://cockpit.localhost:4321/`.

## 5. Prüfung auf dem neuen Rechner

**Teil A: Basis (ohne AEM-Zugang)**

| Befehl | Erwartet |
|---|---|
| `git status` und `git tag -l` | sauber, 11 Tags vorhanden (10 `vorher-stand-*` und `pre-ui-rework`) |
| `npm run typecheck` | keine Meldung |
| `npm run lint` | keine Meldung |
| `npm run test:unit` | alle Tests grün (Stand 09.12.2026: 566) |
| Cockpit starten, Adresse öffnen | Oberfläche erscheint, Reiter und Umgebungen sichtbar |

**Teil B: gegen DEV oder TEST (mit AEM-Zugang)**

1. Im Cockpit den Smoketest auf DEV starten. Erwartet: grün, Login ohne Fehler. Rot mit einem Umgebungsblocker heißt: Adresse, Zugangsdaten oder Netz prüfen.
2. Einen Bildvergleich gegen die vorhandenen Baselines ohne Schreiben laufen lassen (zum Beispiel die Komponentenseiten auf TEST). Erwartet: grün.
   Es entsteht dabei nie eine Baseline: `playwright.config.ts` setzt `updateSnapshots: 'none'`.
3. In der Fehleranalyse eines Laufs prüfen, dass bekannte Probleme als "Bekanntes Problem PB-xxx" erscheinen (Beispiel: Social Media Wall auf DEV).

**Teil C: KI-Stufe**

1. Testlotse: eine Frage zum letzten Lauf stellen. Erwartet: Arbeitsschritte erscheinen, eine Antwort kommt.
2. "Warum ist die Social Media Wall im letzten Lauf rot?" Erwartet: "Bekannt: PB-007" mit Titel und Prüfung.

Alle Teile zusammen entsprechen dem Stand der Abnahme. Weicht etwas ab, siehe Kapitel 8.

## 6. Qualitätsgleichheit: was die Ergebnisse beeinflusst

- **Betriebssystem, Schriften und Browser:** Die Baselines (Vorher-Stand) sind unter macOS mit dem Chromium von Playwright 1.65.0 erzeugt. Ein anderes
  Betriebssystem oder eine andere Schriftbereitstellung kann Bildvergleiche leicht verschieben. Gleicher Stand: macOS, gleiche Playwright-Version
  (`npm ci`), gleiche Browser aus `npx playwright install`. Die Toleranz ist 300 Pixel (`fixtures/visual-tolerance.ts`, `VISUAL_MAX_DIFF_PIXELS`).
- **Baselines nie neu erzeugen**, auch nicht auf dem neuen Rechner, wenn sie abweichen. Sonst geht der Vorher-Stand der Migration verloren. Bei Abweichungen
  zuerst die Ursache klären (Kapitel 8) und gegen den Tag vergleichen (`git diff vorher-stand-dev-20261126 -- tests/__snapshots__/dev fixtures`, für TEST
  `vorher-stand-test-20261130`). Für Läufe im CI sind eigene Baselines im CI-Image nötig. Das ist eine eigene Entscheidung.
- **Zeit und Sprache:** Einige Prüfungen hängen vom Datum ab (Footer "© 2026", Messen-Liste, siehe `docs/probleme/PB-011-…`). Zeitzone und Sprache des Rechners
  sollten wie auf dem bisherigen Rechner eingestellt sein (Deutsch).
- **Parallelität:** Die Suite läuft bewusst mit einem Worker (`workers: 1`). Zwei Läufe gleichzeitig auf derselben Umgebung verfälschen Ergebnisse (Beispiel: PB-010).
- **Netz:** Der neue Rechner braucht denselben Netzzugang zu DEV und TEST wie der bisherige (Author und Publish). Ohne Zugang sind nur die Unit-Tests lauffähig.

## 7. Wann dieses Dokument zu ändern ist

Bei jeder dieser Änderungen Abschnitt und Datum "Stand" anpassen und eine Zeile ins Änderungsprotokoll:

- neue oder geänderte **Versionen** (Node, Playwright, Kiro CLI, macOS), Aktualisierung von `package-lock.json`
- neue **Umgebungsvariable**, neues **Geheimnis** oder neue Datei, die nicht in Git liegt
- neue **Ablage außerhalb des Repos** (Projektordner, `~/.kiro/`, neue Steering- oder MCP-Dateien)
- geänderte **Pfade** in der MCP-Konfiguration oder geänderte Startbefehle
- neue **Prüfschritte** oder geänderte Sollwerte (Zahl der Unit-Tests, Tags, Toleranz)
- neue **Umgebung** oder Änderungen an Zugang und Rollen
- Wechsel des **Betriebssystems** oder Neuerzeugung von Baselines (nach Freigabe)

## 8. Wenn nach dem Umzug etwas abweicht

| Symptom | Wahrscheinliche Ursache | Vorgehen |
|---|---|---|
| Login im Smoketest schlägt fehl | Zugangsdaten, Adresse oder Netz | `.env` prüfen, Erreichbarkeit von DEV und TEST prüfen |
| Viele Bildvergleiche knapp rot (wenige hundert Pixel mehr) | Schriften, OS oder Browser-Version | Playwright-Version und Browser prüfen. Nicht neu erzeugen (siehe PB-003) |
| Firefox-Läufe starten nicht | Cockpit nicht aus Terminal.app gestartet | siehe PB-004 |
| Cockpit auf Port 4321 nicht erreichbar | Reste einer früheren Portweiterleitung | README, Abschnitt zur Bereinigung |
| Testlotse meldet kein KI-Programm | Kiro CLI fehlt oder ist nicht angemeldet | Kapitel 4, Schritt 9 und 10 |
| Testlotse sieht die neuen Werkzeuge nicht | MCP-Pfade nicht angepasst | Kapitel 4, Schritt 8 |
| Historie ist leer | `cockpit/runs/` nicht kopiert | gewollt, falls die Läufe nicht gebraucht werden |

## 9. Übergabe-Checkliste

- [ ] Repository inklusive aller Branches und Tags an `origin`, `git status` sauber
- [ ] `.env` für die neue Stelle neu angelegt, **Passwörter geändert**, alte Zugänge gesperrt
- [ ] Projektordner mit Dokumenten, `.kiro/` und allen **verschickten PDFs** übergeben
- [ ] `.kiro/settings/mcp.json` auf die neuen Pfade angepasst
- [ ] Prüfung Teil A bis C durchlaufen, Ergebnis dokumentiert
- [ ] `cockpit/runs/` übergeben oder bewusst verworfen (siehe unten)
- [ ] Einwilligung und KI-Dienst für die KI-Analyse neu geklärt (Abfluss von Testnamen, Meldungen, optional Screenshots)
- [ ] **Projekt anonymisiert** (siehe Kapitel 10, erster Punkt)
- [ ] Offene Punkte (Testplan Kapitel 12, `AGENTS.md` "Offene Aufgaben") übergeben

**Zu `cockpit/runs/`:** Die Ordner enthalten die Lauf-Historie, die gespeicherten KI-Auswertungen (`analysis-ai.json`) und die Berichte. Der Vorher-Stand ist davon
unabhängig (er liegt in Git). Übernehmen, wenn die Auswertungen nachvollziehbar bleiben sollen. Mindestens `meta.json` und `analysis-ai.json` je Lauf kopieren.

## 10. Offene Punkte

- **Das Projekt muss vor einer Übergabe an Dritte anonymisiert werden.** Der Umfang ist noch festzulegen. Zu prüfen sind:
  - Namen von Personen und von Dienstleistern, auch als Kürzel. Stand 09.12.2026: Das Kürzel des Dienstleisters steht an rund 70 Stellen im Repo
    (`git grep -w <Kürzel>`), vor allem in `AGENTS.md`, `docs/TESTFAELLE.md`, weiteren Arbeitsdokumenten in `docs/`, `README.md` sowie in Kommentaren von Code und Tests. Dazu kommen
    Dokumente im Projektordner (unter anderem eine Datei, deren Name das Kürzel trägt).
  - Kundenbezogene Angaben: Adressen und Hostnamen der Umgebungen (`.env.example`, `cockpit/environments.json`, `README.md`), Ticketnummern, Benutzernamen und
    Pfade, die Namen enthalten.
  - Inhalte in Baselines und Referenzen (Screenshots und gespeicherte Antworten der Website können Namen und Texte zeigen) sowie `cockpit/runs/`.
  - **Git-Verlauf:** Namen in alten Commits, Nachrichten und Tags bleiben auch nach einer Bereinigung im Verlauf stehen. Eine Übergabe ohne Verlauf (neues Repository) oder eine
    Bereinigung des Verlaufs ist eine eigene Entscheidung. Vorher-Stand-Tags dürfen dabei nicht verloren gehen.
  - Die Problem-Sammlung und die Anweisungen an die KI nennen schon heute keine Namen (Prüfung beim Speichern, Regeln im Steering und in den Prompts).
    Das gilt nicht für andere Projektdateien.
- Die Dateien in `.kiro/` und die Projektdokumente liegen nur in der iCloud-Ablage und sind nicht versioniert. Eine Versionierung (eigenes privates Repository für den
  Projektordner, ohne `aem-test-automation/` und ohne `.env`) ist empfohlen, aber noch nicht umgesetzt.
- `.kiro/settings/mcp.json` enthält absolute Pfade. Eine pfadunabhängige Form wäre robuster.
- Node 25 ist die einzige geprüfte Version. Die README nennt "20+".

## Änderungsprotokoll

| Datum | Änderung |
|---|---|
| 09.12.2026 | Erste Fassung. Offener Punkt "Projekt anonymisieren" aufgenommen |
