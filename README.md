# AEM Testautomatisierung

Playwright-/TypeScript-Testautomatisierung für die Fraunhofer AEM 6.5 LTS Migration
(Tickets FHGWCMS-2415 / FHGWCMS-2416). Die Suite prüft über echte Redakteurs-
Gesten, ob die Fraunhofer-Website nach dem Update wie vorher funktioniert. Sie
umfasst 139 AEM-Testfälle in fünf Bereichen (siehe „Gliederung der Tests"),
inklusive Login, dazu Smoketest und Bildvergleiche in Firefox, 43 Capture-Läufe für die Dialog-Referenzen, 9 Referenz-Erfassungen und 456 Unit-Tests
ohne AEM (Stand 23.11.2026). Die vollständige Liste mit Ablauf und Erwartung steht in
[`docs/TESTFAELLE.md`](docs/TESTFAELLE.md).

## Ablauf eines Laufs

Login (`setup`) → **Smoketest** (`smoke`) → alle übrigen AEM-Tests (`chromium`).
Der Smoketest ist die Vorstufe: Ist die Umgebung kaputt, bricht der Lauf nach
≈ 30 s ab, statt viele Einzelfehler zu liefern. Er prüft:
- Author-Oberflächen (Sites, Assets, Posteingang, Tools, Benutzerverwaltung,
  Page-Editor) laden ohne JS-Fehler.
- Publish liefert die echte Startseite `/content/zv/de` und die
  Fraunhofer-Fehlerseite aus.
- Alle OSGi-Bundles sind aktiv, die Replication-Agents sind nicht blockiert.
- Die Tag-Verwaltung lädt und enthält die Samples-Tags.

Die Vorstufe ist über `SMOKE_GATE` schaltbar (`playwright.config.ts`):
- **CLI und CI** (`npm test`, `npx playwright test`): an. Die Vorstufe läuft
  vollständig, auch beim Start eines einzelnen Tests (Playwright führt
  Abhängigkeiten immer komplett aus). Das kostet je Lauf ≈ 30 s (gemessen auf
  TEST). `SMOKE_GATE=0` schaltet sie ab.
- **Cockpit**: aus. Es laufen nur die ausgewählten Tests. Der Schalter
  „Smoketest vorab ausführen" (Weitere Optionen) schaltet sie zu.

Der Login (`setup`) läuft immer mit. Unit-Tests (`--project=unit`) brauchen
weder Login noch Vorstufe.

## Gliederung der Tests

Die Tests sind in fünf Bereiche gegliedert. Das Cockpit zeigt sie in dieser
Reihenfolge, die Stufe (Level) steht in Klammern:

1. **Smoketest**: Ist die Umgebung betriebsbereit?
2. **AEM-Basisfunktionen (Level 1)**: tägliche Redaktionsarbeit (Seiten,
   Eigenschaften, Komponenten einfügen, Versionen, Veröffentlichen, Assets).
3. **Komponenten (Level 2)**: Fraunhofer-Komponenten im Editor und ihre
   Darstellung auf Publish.
4. **Integrationstest**: ACL-Tool, LDAP-Import.
5. **Regressionstest: Bekannte Migrationsrisiken**: Overlays, Fehlerseite,
   Sprachversionen.

Die gesamte Suite ist der Regressionstest der Migration (Vorher-/Nachher).
Bereich 5 bündelt nur gezielte Prüfungen bekannter Einzelrisiken.

## Scope (AEM-Basisfunktionen)

Alle Flows laufen über echte Redakteurs-Gesten in der AEM-Author-UI (keine
API-/DOM-Umgehungen):

- **Seiten-CRUD**: anlegen (Create-Wizard), öffnen, Titel über die Properties-UI
  bearbeiten, löschen auf zwei Wegen (Action-Menü "..." und Backspace-Shortcut)
- **Komponente**: im Page-Editor einfügen und entfernen (Lebenszyklus)
- **Versionierung**: Version über die Zeitachse der Konsole erstellen und
  "Auf diese Version zurück" wiederherstellen
- **Replication**: Aktivieren (Quick Publish) und Deaktivieren (Veröffentlichung
  verwalten / Wizard)
- **Seiten kopieren, verschieben, umbenennen** über die Konsole und den
  Verschieben-Assistenten
- **Seiteneigenschaften**: Navigationstitel, Untertitel, Beschreibung speichern
  und erneut prüfen; einen Tag über das Tag-Feld setzen
- **Asset-Upload**: Bild in einen eigenen Testordner unter `/content/dam/fhgtest`
  hochladen, Verarbeitung abwarten, Ordner löschen

Komponentenfelder befüllt der Bereich Komponenten (FAQ mit Textblock bis
Publish), die 43 Komponenten (11 priorisierte und 32 weitere) prüft er über ihre Dialoge. Die
visuelle Prüfung der Testseite (VIS-1) gehört ebenfalls dorthin und nutzt
vorerst die leere Seite (siehe `shortcut:`-Notiz im Spec).

## Weitere Bereiche (JET-Antworten vom 04.11.)

Aufbauend auf den Basisfunktionen sind folgende Bereiche automatisiert (Details
in [`docs/TESTFAELLE.md`](docs/TESTFAELLE.md)):

- **Komponenten-Dialoge (Author)** für 43 Komponenten (11 priorisierte, 32 weitere Vorschläge) auf
  Basis von `/content/samples`: Dialog öffnet, alle Reiter, Felder vorhanden und
  gegen eine Referenz (Vorher-Stand) befüllt; leere Felder werden gemeldet.
- **Komponente befüllen (FAQ mit Textblock)**: in einer Testseite einfügen,
  Dialog ausfüllen, im Editor und auf Publish prüfen.
- **Visuelle Regression (Publish)** der gerenderten Komponenten-Seiten und der
  Fehlerseite — nur Publish (JET-Vorgabe).
- **ACL-Tool (Integrationstest)**: Konsole erreichbar + AC-Tool-Bundles aktiv.
- **LDAP-/Visitenkartenimport (Integrationstest, nur TEST)**: Importseite über Tools öffnen,
  Kontakt suchen und den ersten Treffer in die Visitenkarten-Spielwiese
  `/content/businesscards/fhgtest` importieren. Danach Auto-Cleanup.
- **Overlays (Regressionstest)**: Asset-Finder (Visitenkarten, Externe Links).
  Download-Dialog: Asset per Drag & Drop aus dem Asset-Finder setzen und
  ersetzen. Baum wiederherstellen (Timeline): Formular öffnen und abbrechen, gelöschte Unterseite wiederherstellen.
- **Tags im Suchergebnis (Regressionstest, Publish)**: Die Filterseite der
  Samples liefert getaggte Treffer. Fehlende `cq:tags` werden klar benannt.
- **Sprachversionen (Regressionstest, Publish)**: Die Sprachwahl „English"/„Deutsch"
  öffnet die Gegenseite, und `hreflang` verweist gegenseitig. Geprüft am Seitenpaar
  `/content/zv/de/datenschutzerklaerung` und `/content/zv/en/data-protection-policy`.

Die Komponenten-/Overlay-Tests laufen gegen Author (DEV **oder** TEST über
`AEM_BASE_URL`); die Samples müssen in der Zielumgebung vorhanden sein. Die
Selektoren sind gegen DEV und TEST verifiziert, der LDAP-Import nur gegen TEST
(siehe AGENTS.md, „Diag-Specs").

Nicht im Scope: Formulare/Mailversand und Double-Opt-in (FHG-Klärung offen),
Suche/Oak-Indizes, User-Admin-Grundfunktionen und Berechtigungs-/Rollentests.

## Voraussetzungen

- Node.js 20+
- Netzzugriff auf die AEM-Author-Umgebung (DEV oder TEST). Die Samples-basierten
  Tests brauchen die Beispielseiten; die liegen auf DEV und TEST (auf TEST von uns mit Freigabe veröffentlicht, siehe AGENTS.md).
  Für die Publish-Prüfungen (visuelle Regression, Replication, Sprachversionen,
  Komponente befüllen) zusätzlich die Publish-Instanz (`AEM_PUBLISH_URL`).

## Setup

Einrichtung auf einem anderen Rechner, Übergabe und Prüfung der gleichen Qualität: [`docs/Einrichtung_und_Rechnerwechsel.md`](docs/Einrichtung_und_Rechnerwechsel.md).

```bash
npm ci   # nicht `npm install`: nur `npm ci` hält die Versionen aus package-lock.json
npx playwright install chromium firefox   # Firefox nur für FF-1, FF-2
cp .env.example .env   # Werte eintragen (siehe unten)
```

### Umgebungsvariablen (`.env`)

| Variable              | Pflicht | Beschreibung                                                     |
| --------------------- | ------- | --------------------------------------------------------------- |
| `AEM_BASE_URL`        | ja      | Author-Basis-URL, ohne Slash am Ende                            |
| `AEM_ENV`             | ja      | `test` \| `dev` \| `legacy` (trennt die Screenshot-Baselines; `legacy` = Hydra, derzeit ungenutzt) |
| `AEM_USER`            | ja      | Login-Benutzer                                                  |
| `AEM_PASSWORD`        | ja      | Login-Passwort                                                  |
| `AEM_PLAYGROUND_PATH` | nein    | Spielwiese (Default `/content/fhgtest`); nur hier wird geschrieben |
| `AEM_READONLY_PATH`   | nein    | Nur-lesender Pfad (Default `/content/zv`); derzeit von keinem Test genutzt (der Smoketest hat `/content/zv/de` fest) |
| `AEM_TEST_COMPONENT`  | nein    | Komponente für den Insert-Flow (Default `Verweis`)              |
| `AEM_PUBLISH_URL`     | nein    | Publish-Basis-URL für alle Publish-Prüfungen; fehlt sie, Ableitung aus `AEM_BASE_URL` (author→publish1), sonst Skip. Das Cockpit setzt sie aus dem Preset |
| `AEM_SAMPLES_ROOT`    | nein    | Wurzel der Komponenten-Beispielseiten (Default `/content/samples/de/components`) |
| `LDAP_SEARCH_QUERY`   | nein    | Vorname für den LDAP-Kontakttest (Default `Max`)                |
| `AEM_BUSINESSCARD_PLAYGROUND_PATH` | nein | Schreibziel des LDAP-Imports (Default `/content/businesscards/fhgtest`) |
| `AEM_DAM_PLAYGROUND_PATH` | nein | DAM-Spielwiese des Asset-Tests (Default `/content/dam/fhgtest`); der Test schreibt nur in einen eigenen Testordner darin |
| `ERROR_PAGE_PATH`     | nein    | Pfad der Fehlerseite für die Publish-Regression (Default `/content/samples/de/qa-seite-gibt-es-nicht`) |
| `AEM_DOWNLOAD_COMPONENT` | nein | Overlay-Titel der Download-Komponente (Default `Herunterladen`) |
| `AEM_RESTORE_TREE_PAGE` | nein | Seite relativ zur Spielwiese für „Baum wiederherstellen" (Default `/de`) |

Secrets gehören nicht ins Repo. `.env` und `playwright/.auth/` sind in `.gitignore`.

## Ausführen

```bash
npm test                      # komplette Suite (Login, Smoketest als Vorstufe, Tests)
npm run test:basics           # nur AEM-Basisfunktionen (Level 1)
npm run test:components       # Komponenten: Dialoge, FAQ befüllen, visuelle Regression
npm run test:integration      # Integrationstest: ACL-Tool + LDAP-Import
npm run test:regression       # Regressionstest: Overlays, Fehlerseite, Sprachversionen
npm run test:unit            # Unit-Tests (ohne AEM/Login), 4 Worker, etwa 45 s
npx playwright test --project=smoke  # nur Smoketest (Login + Vorstufe)
npm run capture-dialogs       # Referenz-Fixtures der Komponenten-Dialoge erzeugen (Vorher-Stand)
npm run baseline:visual       # ALLE visuellen Baselines erzeugen (Publish-URL/Env setzen)
npm run baseline:firefox      # Firefox: nur FEHLENDE Baselines erzeugen (vor dem Upgrade, eigenes Terminal)
npm run update-snapshots      # visuelle Baselines neu erzeugen (ganze Suite)
npm run report                # HTML-Report öffnen
npm run typecheck && npm run lint
```

## Architektur

```
config/env.ts              Env-Konfig + Validierung + Pfad-Guard
pageobjects/
  SitesConsolePage.ts      Konsole: CRUD, Kopieren, Verschieben/Umbenennen, Eigenschaften,
                           Replication, Versionierung, Baum wiederherstellen
  AssetsConsolePage.ts     Assets: Testordner anlegen, Upload, Verarbeitung, Löschen
  PageEditor.ts            Page-Editor: Komponente einfügen (auch in Container), konfigurieren, entfernen
  SamplesComponentPage.ts  Samples-Seite öffnen, Konfig-Dialog öffnen/auslesen
  PublishPage.ts           Gerenderte Seite auf Publish
  OverlayChecks.ts         Asset-Finder, Asset-Feld per Drag & Drop
  LdapImportPage.ts        LDAP-Visitenkartenimport (Tools)
fixtures/
  test-fixtures.ts         Page Objects, eindeutige Testnamen, Auto-Cleanup
  samples-components.ts    Die 43 Komponenten (Seite, Overlay-Titel)
  dialog-reference.ts      Lesen/Schreiben der Dialog-Referenzen
  component-dialogs/       Referenz je Komponente (Vorher-Stand)
  assets/qa-upload.png     Testbild für den Asset-Upload (32 x 32)
tests/auth.setup.ts        Login -> storageState
tests/smoke.spec.ts        Smoketest (eigenes Projekt `smoke`, Vorstufe)
tests/basics/              CRUD, Kopieren/Verschieben/Umbenennen/Eigenschaften, Komponente,
                           Versionierung, Replication, Asset-Upload, VIS-1 (Bereich Komponenten)
tests/components/          Dialoge, Capture, FAQ befüllen, Publish-Visual
tests/integration/         ACL-Tool, LDAP-Import
tests/regression/          Overlays, Fehlerseite, Sprachversionen
tests/unit/                Pfad-Guard, Publish-URL, Cockpit-Logik (kein AEM nötig)
tests/__snapshots__/<env>/ Visual-Baselines pro Umgebung
```

Der **Pfad-Guard** (`assertWithinPlayground`) erzwingt, dass Schreiboperationen
nur unterhalb von `AEM_PLAYGROUND_PATH` (Seiten),
`AEM_BUSINESSCARD_PLAYGROUND_PATH` (Visitenkarten) und `AEM_DAM_PLAYGROUND_PATH`
(Assets) laufen. `/content/zv` bleibt lesend. In der DAM-Spielwiese liegen
fremde Assets: Der Asset-Test arbeitet nur in einem eigenen Testordner. Vor
jedem Löschen prüfen die Page Objects, dass genau der eigene Eintrag ausgewählt
ist (Vorfall 18.11.2026).

**Testtitel** beginnen immer mit einem Großbuchstaben. Ein Code-Bezeichner am
Anfang bekommt einen deutschen Begriff davor, z.B. `Blocker-Erkennung (detectBlocker): …`.
Jeder Test und jede Suite trägt zusätzlich einen **englischen Anzeigenamen** für das Cockpit
(Sprache EN): `test('Seite anlegen', titleEn('Create a page'), async …)` und
`test.describe('…', { tag: '@level1', annotation: describeEn('…') }, …)`, Helfer in
`fixtures/titles.ts`. Der deutsche Titel bleibt maßgeblich für `--grep` und Baselines; ein
Test in `tests/unit/titles-en.spec.ts` meldet fehlende englische Namen.

### AEM-UI-Besonderheiten (hart erarbeitet, nicht leichtfertig ändern)

- **Timing**: Die Granite-Konsole bindet ihre Selektions-Handler erst nach dem
  asynchronen Laden. `open()` wartet daher auf `networkidle`; `selectItem` wartet
  zustandsbasiert, bis die Action-Bar erscheint (sonst bleibt sie 0px breit).
- **Overflow-Buttons**: Löschen/Veröffentlichung verwalten liegen im "..."-Menü
  (`button[icon="more"]:visible`), nicht direkt in der Bar.
- **Editor-Overlays**: Platzhalter/Komponenten sind `div[role=button]`, die
  Playwright als "not enabled" sieht -> `hover({force})` + `click({force})`.
- **Zeitachse**: Versionierung sitzt in der Konsole (Rail-Umschalter "Timeline"),
  nicht im Page-Editor.
- **Verschieben/Umbenennen**: Das Ziel im Assistenten gilt erst, wenn das
  versteckte Feld `destPath` gesetzt ist. Der Auftrag läuft im Hintergrund.
- **Assets-Konsole**: Auswahl nur in der Spaltenansicht, nicht per Hover in der
  Kartenansicht.
- Weitere Details in AGENTS.md („AEM-UI-Patterns").

## Vorher-/Nachher-Vergleich (alt vs. neu)

Die Referenz ist der Stand **vor dem Upgrade** auf DEV und TEST (dort läuft noch die alte Software). Die
ursprünglich vorgesehene Referenzumgebung „Hydra" ist voraussichtlich nicht erreichbar. Baselines liegen pro
`AEM_ENV` getrennt. Workflow:

```bash
AEM_ENV=dev  npm run baseline:visual   # VOR dem Upgrade: Vorher-Stand erzeugen (ebenso für test)
AEM_ENV=dev  npm test                  # NACH dem Upgrade: gegen den Vorher-Stand vergleichen
```

**Nach dem Upgrade keine Baselines oder Dialog-Referenzen neu erzeugen**, sonst ist der Vorher-Stand weg.

Konsistente Screenshots brauchen dieselbe Ausführungsumgebung. Baselines deshalb
in CI (Playwright-Docker-Image) erzeugen, nicht lokal.

### Vorher-Stand jetzt festhalten (vor der Migration)

Die Migration hat noch nicht begonnen — der aktuelle Stand ist der Vorher-Stand
und sollte dringend festgehalten werden.

**Über das Cockpit (empfohlen):**
1. `npm run cockpit` starten, Umgebung **DEV** (Standard).
2. Visuelle Tests wählen: in der Gruppe „Komponenten (Level 2)" die Tests
   „Gerenderte Seite "…" entspricht Baseline" (Publish-Komponenten) und
   „Gerenderte Seite entspricht Baseline" (Testseite), in der Gruppe
   „Regressionstest: Bekannte Migrationsrisiken" „Fehlerseite (404) entspricht
   Baseline". Das Suchfeld mit „Baseline" filtert genau diese Tests.
3. „Weitere Optionen" aufklappen → **„Baselines aktualisieren"** anhaken.
4. **Tests starten** → erzeugt die Baselines. Danach denselben Lauf OHNE den
   Haken = Vergleich.
Credentials kommen aus der `.env`, Author- und Publish-URL aus dem gewählten
Preset (`cockpit/environments.json`).

**Über die CLI (alternativ):**
```bash
# 1) Komponenten-Dialoge als Referenz-Fixtures (Author).
AEM_ENV=<umgebung> AEM_BASE_URL=<author> npm run capture-dialogs
#    -> fixtures/component-dialogs/*.json; leere Felder werden gemeldet.

# 2) Alle visuellen Baselines (basics + Publish-Komponenten + Fehlerseite).
AEM_ENV=<umgebung> AEM_PUBLISH_URL=<publish> npm run baseline:visual
```

Nach der Migration denselben Lauf ohne Capture/Update als Vergleich fahren.

## CI

`.github/workflows/playwright.yml` läuft im Image `mcr.microsoft.com/playwright`,
liest Credentials aus Repository-Secrets und lädt Report/Traces als Artefakt hoch.

## Cockpit (Tests starten und auswerten)

Eine lokale Weboberfläche zum Auswählen, Konfigurieren, Starten und Auswerten der
Tests — als intuitive Alternative zur CLI. Die Tests/Suiten selbst bleiben
unangetastet; die UI ruft nur `playwright` auf.

*Bis 19.11.2026 hieß das Cockpit „Web-UI" (Ordner `webui`, `npm run webui`, `WEBUI_*`).*

```bash
npm run cockpit        # Service startet auf http://cockpit.localhost:4321/, öffnet den Browser
```

**Aufbau (seit 19.11.2026)**: Drei Reiter. **Testlauf** führt in drei Schritten (Tests
auswählen → Umgebung wählen → Ausführung festlegen) und hat eine immer sichtbare
Start-Leiste. Geschlossene Schritte zeigen ihre Auswahl als Zusammenfassung;
Der Umschalter oben rechts wechselt zwischen „Assistent" (ein Schritt nach dem anderen) und „Alle Schritte" (alle zugleich). **Ergebnisse** zeigt die Kernaussage des
Laufs („2 von 6 Tests fehlgeschlagen"), Fehlschläge zuerst, Statusfilter, je Fehlschlag eine Kurzmeldung mit Link zur
Fehleranalyse (Details, Bildvergleich und Trace stehen dort), bei den übrigen Tests Details und Artefakte sowie rechts die früheren Läufe.
Endet ein über „Ergebnisse“ verfolgter Lauf mit Fehlschlägen, öffnet sich die Fehleranalyse von selbst (abschaltbar in den Einstellungen). Die **Einstellungen** (Zahnrad) enthalten unter „Werkzeuge“ Aufräumen,
Referenzbilder vergleichen und den Playwright UI-Mode. Die Oberfläche ist hell oder
dunkel und deutsch oder englisch (US). Beides wählst du in den **Einstellungen** (Zahnrad oben rechts): jeweils „Wie das System“ (Standard; Sprache: Deutsch → DE, sonst EN) oder fest. Die Wahl gilt dauerhaft, auch nach einem Neustart von `npm run cockpit`. Testtitel und Playwright-Texte bleiben unübersetzt. Die Farbpalette steht zentral
in `cockpit/public/tokens.css`.

Der Standardbrowser öffnet sich automatisch (abschaltbar via `COCKPIT_NO_OPEN=1`).

**Adresse `http://cockpit.localhost:4321/`** (ohne Einrichtung). `http://localhost:4321/`
funktioniert weiter gleichwertig.

- Namen auf `.localhost` zeigen immer auf den eigenen Rechner. Chrome und Firefox lösen sie
  selbst auf, macOS auch systemweit. Ein hosts-Eintrag ist nicht nötig. Nur falls ein Programm
  den Namen nicht findet: `127.0.0.1 cockpit.localhost` in die hosts-Datei eintragen oder mit
  `COCKPIT_URL=http://localhost:4321/ npm run cockpit` starten.
- Chrome behandelt `*.localhost` wie `localhost` als sicheren Kontext, ohne „Nicht sicher"-Hinweis.
  Ein eigener Name ohne `.localhost` (z. B. `http://cockpit:4321/`) bekommt den Hinweis
  (geprüft 19.11.2026 mit Chrome 157 und Chromium 158 über `window.isSecureContext`).
- `COCKPIT_URL` ändert nur die ausgegebene und im Browser geöffnete Adresse. Der Dienst
  lauscht weiter nur auf `127.0.0.1` (keine Netzwerkfreigabe).
- Der Port bleibt in der Adresse. Ohne Port (Port 80) geht es nicht sauber: macOS erlaubt
  Port 80 an `127.0.0.1` nur mit Root (`EACCES`), und eine pf-Weiterleitung 80 → 4321 legte am
  19.11.2026 direkte Verbindungen zu Port 4321 lahm (Handshake hing, auch die Neustart-Prüfung).
  Kein `sudo npm run …`: dann liefe auch Playwright als root.
- `localhost` und `cockpit.localhost` sind verschiedene Browser-Ursprünge: Theme, Sprache und
  letzte Optionen werden je Adresse getrennt gespeichert.
**Beenden**: „Beenden"-Button oben rechts in der UI oder `Strg+C` im Terminal —
beides stoppt einen laufenden Test, schließt die Verbindungen und gibt den Port
frei.

**Erneuter Start bei laufender UI**: Läuft bereits ein Cockpit auf dem Port,
fragt `npm run cockpit` im Terminal nach („Neu starten? [j/N]"). Bei „j" wird die
laufende Instanz sauber beendet (über `/api/shutdown`) und neu gestartet. Ohne
Terminal (z.B. in einer Pipe) bricht der Start ab, statt ungefragt zu beenden.
`COCKPIT_FORCE=1 npm run cockpit` überspringt die Rückfrage und startet sofort neu
(für Debugging/Skripte).

**Port-Prüfung beim Start** (`cockpit/portguard.ts`): Ist der Port belegt und antwortet das Cockpit
dort nicht (hängende Instanz), ermittelt der Start per `lsof`, wer ihn hält. Ist es ein Cockpit
**dieses Projekts**, fragt er nach („Beenden und neu starten? [j/N]", `COCKPIT_FORCE=1` überspringt
die Rückfrage), beendet es (erst SIGTERM, nach 3 s SIGKILL) und startet auf dem Port. Belegt ein
**fremder** Prozess den Port, wird nichts beendet; die Meldung nennt PID und Befehl und schlägt einen anderen
`COCKPIT_PORT` vor. Nach dem Start prüft das Cockpit, ob es auf Verbindungen von diesem Rechner antwortet,
und warnt sonst (siehe unten).

**Browser meldet „Website nicht erreichbar“, obwohl `npm run cockpit` läuft**: Das Cockpit lauscht, aber
Verbindungen zum Port kommen nicht an (`ERR_CONNECTION_TIMED_OUT`, `netstat` zeigt `SYN_RCVD`). Bekannte
Ursache: Reste der pf-Weiterleitung 80 → 4321 vom 19.11.2026 (`/etc/pf.anchors/cockpit` und
`/Library/LaunchDaemons/local.cockpit.pf.plist` laden sie bei jedem Systemstart neu). Der Start-Selbsttest
nennt sie, wenn sie noch da ist. Entfernen (Administratorrechte):
```bash
sudo pfctl -a com.apple/cockpit -F all
sudo launchctl bootout system /Library/LaunchDaemons/local.cockpit.pf.plist
sudo rm /Library/LaunchDaemons/local.cockpit.pf.plist /etc/pf.anchors/cockpit
```
Ohne Eingriff hilft ein anderer Port: `COCKPIT_PORT=4322 npm run cockpit`. Die Oberfläche ist geführt aufgebaut (Was testen → Umgebung → Wie
ausführen → Start); Tests erscheinen mit lesbarem Namen, der Dateipfad steht
dezent daneben. Funktionen:

- **Auswahl**: nach Bereich gruppiert, jeder Bereich ein **einklappbarer
  Block** (standardmäßig zu; die Kopfzeile zeigt die Trefferzahl). Darunter die
  einzelnen Tests — **ein Haken = ein Test**, mit dezenter Herkunft (Suite).
  Bereichs-Checkbox wählt alle Tests des Bereichs; „Alle/Keine" wirken auf den
  gesamten Katalog (nicht nur das Gefilterte). `chromium`-Tests ziehen das
  `setup`-Projekt (Login) automatisch mit; `setup` ist kein wählbarer Testfall.
  Live-Log und Ergebnistabelle zeigen den Login nur, wenn er fehlschlägt.
  Gestartet werden genau die ausgewählten Tests. Der Smoketest läuft nur, wenn
  er ausgewählt ist oder „Smoketest vorab ausführen" an ist (Gate: schlägt er
  fehl, laufen die übrigen Tests nicht).
  - **Suchfeld**: filtert live nach Testname, Bereich, Tag oder Datei; passende
    Blöcke klappen automatisch auf. Die Auswahl bleibt über das Filtern erhalten.
  - **Chips**: die aktive Auswahl erscheint als Chips (pro Bereich mit Anzahl);
    ein Klick auf das × wählt diesen Bereich ab, „Alle abwählen" leert alles.
  - **Ausgeblendete Bereiche**: Einträge mit `"hidden": true` in
    `cockpit/categories.json` erscheinen NICHT in der Auswahl (laufen weiter über
    CLI/CI). So ausgeblendet: **Unit** (fachlich irrelevant für den Tester) und
    **Werkzeuge** (`@tooling`, z.B. der Dialog-Capture-Lauf).
  - Die Bereiche kommen aus Playwright-Tags (z.B. `@smoke`, `@level1`) und sind
    in `cockpit/categories.json` auf lesbare Namen gemappt — neue Stufe = neuer
    Eintrag dort plus Tag an den Tests.
- **Umgebung**: DEV/TEST aus `cockpit/environments.json`. Nach jedem Start von `npm run cockpit`
  ist **keine Umgebung vorgewählt**: Sie wird bewusst gewählt, bevor ein Lauf startet. Ein Reload
  behält die Wahl, ein Neustart des Dienstes nicht. Die UI setzt daraus `AEM_BASE_URL`, `AEM_PUBLISH_URL` und `AEM_ENV`; **AEM-Credentials kommen weiter aus `.env`**
  (werden nie in der UI eingegeben; nur die optionalen KI-Angaben sind eingebbar, siehe „Fehleranalyse und KI-Option“). Die Publish-URL steht je Preset als
  `publishUrl` in `cockpit/environments.json` und überschreibt `AEM_PUBLISH_URL` aus
  `.env`. Fehlt `publishUrl` im Preset, gilt der Wert aus `.env`.
- **Zuletzt verwendete Optionen**: Umgebung, Ausführungsmodus, Tempo und die
  Zusatzoptionen (grep/repeat/workers/Baselines) werden pro Browser in
  `localStorage` gemerkt und beim nächsten Start (auch nach Service-Neustart)
  wiederhergestellt. Die Testauswahl wird bewusst NICHT gemerkt. Ist eine
  gemerkte Umgebung nicht mehr vorhanden, greift wieder das primäre Preset. LEGACY ist kein UI-Preset mehr (kein
  aktueller Nutzen); der Vorher-/Nachher-Vergleich läuft weiter per CLI mit
  `AEM_ENV=legacy` (siehe unten). Die Referenzumgebung „Hydra" ist voraussichtlich nicht
  erreichbar, als Referenz dient der Stand vor dem Upgrade auf DEV und TEST.
- **Umgebungs-Einschränkung je Test**: Ein Test mit Tag `@env:<id>` (z.B.
  `@env:test`) läuft nur in diesen Umgebungen. In der Auswahl werden solche Tests
  bei einer nicht passenden Umgebung **ausgegraut** (Tooltip „In der ausgewählten
  Umgebung nicht verfügbar") und fallen aus der Auswahl. Ohne `@env:*`-Tag läuft
  ein Test überall. Die harte Absicherung bleibt zusätzlich der `test.skip` im
  Testcode (greift auch bei CLI/CI). Aktuell so eingeschränkt: der LDAP-Import
  (`@env:test`).
- **Ausführung**: headless oder headed (sichtbar). Im sichtbaren Modus wählbares
  Tempo in festen Stufen: Normal (Playwright-Standard) · Etwas langsamer ·
  Langsam · Sehr langsam — die langsameren Stufen pausieren pro Aktion. Sind nur
  Unit-Tests ausgewählt (laufen ohne Browser), werden „Sichtbar" und die
  Tempo-Stufen ausgegraut.
- **Button „Playwright UI-Mode öffnen"** (im Ergebnisbereich): startet Playwrights
  eigene Oberfläche in einem separaten Fenster. Übernimmt Projekte und
  `--grep`-Filter; die Datei/Zeile-Testauswahl kann `--ui` technisch nicht
  vorfiltern (dort das Suchfeld nutzen). Die Umgebung wählt man
  dort per Radio-Button (DEV/TEST, ohne Wahl ist der Button gesperrt). Sie gilt
  nur für den UI-Mode, die Umgebung im Testlauf bleibt.
  Ohne Testauswahl zeigt er die AEM-Tests ohne Unit-Tests.
  Läuft unabhängig vom Cockpit und blockiert keinen weiteren Lauf.
- **Zusatzoptionen**: `--grep`, `--repeat-each`, `--workers` (Default 1 wegen der
  AEM-Instanz), `--update-snapshots`. **„Baselines aktualisieren"** ist der
  UI-Weg, um visuelle Vorher-Baselines zu erzeugen: betroffene visuelle Tests
  wählen, Haken setzen, starten (siehe „Vorher-Stand festhalten").
- **„Bildvergleiche gegen die Baselines von TEST/DEV"** (Weitere Optionen, ab 30.11.2026): Die Bildvergleiche nutzen die
  Baselines der anderen Umgebung, z. B. DEV nach dem Upgrade gegen den Vorher-Stand von TEST. Die Beschriftung nennt die
  andere Umgebung. Es wird nie geschrieben (`--update-snapshots=none`), „Baselines aktualisieren" ist dann gesperrt.
  Auf der Kommandozeile: `BASELINE_FROM=test AEM_ENV=dev … npx playwright test …`; mit Update-Flag bricht der Start ab.
  Nur ein Hilfsvergleich: Der echte Vorher-Stand einer Umgebung bleibt ihr eigener.
- **Bereich „Firefox"** (ab 30.11.2026): Smoketest und Bildvergleiche im Projekt `firefox` (MAN-03), als
  eigene Gruppe am Ende der Liste. Dieselben Tests stehen auch unter ihrem Bereich, laufen dort aber nur in Chrome.
  Firefox-Tests lassen sich nicht mit anderen mischen (der Start ist dann gesperrt) und fehlen bei „Alle auswählen".
  Das Cockpit aus Terminal.app starten, nicht aus Kiro: Dort startet Firefox nicht. Die Bildvergleiche brauchen
  Firefox-Baselines (`npm run baseline:firefox` oder „Baselines aktualisieren" im Lauf der Firefox-Tests).
- **Testliste**: Der Server lädt sie neu, sobald sich Testdateien, die Config oder die Bereiche ändern. Ein länger
  laufendes Cockpit zeigte vorher die alte Liste (30.11.2026: 109 statt 135 Tests).
- **Kommandovorschau**: zeigt den exakten `playwright`-Aufruf vor dem Start.
- **Live-Log** während des Laufs (SSE) + grün/rot. Ein eigener Reporter
  (`cockpit/live-reporter.ts`) schreibt jeden Test schon beim Start
  (`[n/m] … › Titel`). Ergebnis und Dauer hängt er dahinter an, z.B. `✓ 12.3s`,
  `✘ Timeout 90.0s` oder `– übersprungen 0.1s` mit Grund. Schreibt der Test
  zwischendurch selbst etwas, folgt das Ergebnis in einer eigenen `↳`-Zeile. Bei
  Fehlern stehen die ersten Zeilen der Meldung direkt darunter. Am Ende kommt die
  Gesamtdauer.
  **Live-Stand** (seit 07.12.2026): Über dem Log steht beim aktiven Lauf eine Karte mit „N von M Tests fertig", Balken, Zählern
  (bestanden, fehlgeschlagen, übersprungen), dem laufenden Test und der Liste der Tests (Fehlschläge zuerst). Sie wird im Browser aus dem
  Live-Log berechnet (`parseRunProgress`, `liveRunView` in `logic.js`) und baut sich nach einem Neuladen aus dem Log-Puffer des Servers
  wieder auf. Das Log selbst ist zugeklappt und öffnet sich bei Blocker, Verbindungsverlust oder fehlendem Bericht. Beim ersten
  fehlgeschlagenen Test zeigt die Kopfzeile „Tests laufen, mit Fehlern" (rot). Bildvergleiche und Fehleranalyse gibt es erst nach dem Ende,
  weil Playwright die Artefakte erst dann schreibt.
  Die Statuszeile zeigt dazu „läuft seit m:ss · letzte Ausgabe vor m:ss" als
  Lebenszeichen bei langen Headless-Tests. Nach einem Reload zählt sie ab dem
  echten Laufstart.
- **Button „Report & Traces"**: der native Playwright-HTML-Report inkl.
  Screenshots/Traces/Videos. `/report` leitet auf den neuesten Lauf-Report um
  (`/report/<id>/`), aus `cockpit/runs/` ermittelt — überlebt einen Neustart der
  Cockpit. Jeder Lauf erzeugt seinen eigenen, in sich geschlossenen HTML-Report
  unter `cockpit/runs/<id>/html/` (mit eingebetteten Artefakten in `html/data/`).
  In der **Frühere Testergebnisse**-Ansicht hat jeder frühere Lauf einen eigenen „Report & Traces"-Link.
- **Frühere Testergebnisse**: alle bisherigen Läufe, gruppiert
  nach **Jahr/Monat/Tag** (jeweils einklappbar). Toolbar zeigt Gesamt-Speicher
  und Anzahl. Pro Lauf: Status-Badge (✓/⚠ instabil/✗/⊘/●), Uhrzeit, Umgebung, Einstellungen
  (z.B. „Sichtbar, Sehr langsam, 3×, Smoketest vorab"; ab 19.11.2026), Testergebnis,
  Speicherplatz und „Report ↗"-Link. „Neu starten" nutzt die aktuellen
  Einstellungen der Oberfläche, nicht die gespeicherten. Klick auf Zeile lädt Ergebnis in die
  Ergebnistabelle (minimaler Scroll, aktive Zeile grün markiert).
  - **Aufräumen**: Läufe per Checkbox wählen, „X Einträge löschen"-Button, Bestätigungs-Dialog.
  - **Neu starten**: markierte Läufe erneut ausführen — übernimmt die originale
    Test-Auswahl, startet gegen die aktuell gewählte Umgebung.
- **Gefilterte Tests erneut starten**: Ist in der Ergebnisansicht ein Filter aktiv (Fehlgeschlagen, Instabil,
  Übersprungen, Bestanden), erscheint unter den Filtern der Button „N fehlgeschlagene Tests erneut starten“.
  Er startet genau diese Tests als neuen Lauf, mit den aktuellen Einstellungen der Oberfläche und der aktuell
  gewählten Umgebung (nicht denen des angezeigten Laufs). Jeder Test läuft einmal, auch wenn der Lauf mit
  „Wiederholungen“ > 1 lief; der Login zählt nicht mit. Firefox-Tests lassen sich nicht mit anderen mischen
  (Button gesperrt, Hinweis im Tooltip). Während eines Laufs ist der Button gesperrt. Bei „Alle“ erscheint er nicht.
- **Ergebnistabelle**: Spalten Bereich · Testsuite · Test · Status · Dauer · Artefakte.
  „Bereich“ zeigt den Testbereich mit Stufe, z.B. „Basisfunktionen (L1)“.
  Fehlermeldungen sind ausklappbar, Wiederholungen (Retries) werden markiert.
  Bei „Wiederholungen" > 1 steht jeder Durchlauf in einer eigenen Zeile
  („Durchlauf 2/3"). Ein Test, der erst im Wiederholungsversuch grün wird, gilt
  als **instabil** (Playwright-Status `flaky`): gelbes Badge „⚠ instabil" in der
  Tabelle, „davon N instabil" in der Zusammenfassung, in der Historie „⚠" statt
  „✓" und „· N instabil". Ältere Läufe rechnet die Historie beim ersten Laden
  einmalig aus ihrer `report.json` neu und schreibt die Summary in `meta.json` zurück.
  Übersprungene Tests zeigen den Skip-Grund direkt in der Test-Spalte. Bei
  fehlenden Referenz-Fixtures erscheint ein gelbes Banner mit „Capture jetzt
  ausführen"-Button.
- **Artefakt-Icons**: 🔍 Trace (öffnet trace.playwright.dev direkt),
  🖼️ Screenshot, 🎥 Video,
  🎯 Baseline, 👁️ Aufnahme, 🆚 Diff. Tooltip beim Hovern zeigt den Namen.
- **Aufräum-Task** (eigener Abschnitt in der Konfig-Spalte „Testseiten
  aufräumen"): durchsucht **alle Umgebungen** (DEV und TEST, unabhängig von der
  Umgebungswahl oben) und zeigt die Treffer je Umgebung getrennt. Findet
  verwaiste Testseiten, Visitenkarten und Asset-Testordner direkt unter den
  Spielwiesen `AEM_PLAYGROUND_PATH`, `AEM_BUSINESSCARD_PLAYGROUND_PATH` und
  `AEM_DAM_PLAYGROUND_PATH` (Schema `<level>-<testslug>-<zeitstempel>-<uuid>`,
  optional mit Dateiendung, alle Test-Level). Fremde Inhalte der Spielwiesen
  (z.B. vorhandene Assets in `/content/dam/fhgtest`) erkennt er nicht als
  Testdaten und löscht sie nie. Gelöscht wird auf
  der Umgebung, bei der die Seite steht. Die Bestätigung nennt sie, z.B. „2 auf
  TEST". Ist eine Umgebung oder Spielwiese nicht erreichbar, erscheint ein
  Hinweis, die übrigen werden trotzdem durchsucht. Rein manuell; Author-URLs
  kommen serverseitig aus `environments.json`, Credentials aus `.env`. Der
  Pfad-Guard lässt nur Testseiten direkt unter einer Spielwiese zu.
- **Blocker-Erkennung**: schlagen alle Tests mit Login-/Erreichbarkeits-/Timeout-
  Fehlern fehl, weist die UI auf einen wahrscheinlichen Umgebungs-Blocker hin
  (statt es als einzelne Funktionsfehler zu zeigen). Ist ein Smoketest rot,
  meldet sie „Umgebungs-Blocker: Smoketest fehlgeschlagen (<Test>)". Die übrigen
  Tests stehen dann als übersprungen in der Tabelle.

- **Artefakt-Archivierung**: Traces, Screenshots und Videos landen lauf-spezifisch
  unter `cockpit/runs/<id>/artifacts/`. Beim Löschen eines Laufs werden alle
  Artefakte mitentfernt. `test-results/` wird weiterhin von Playwright angelegt
  (normales Verhalten), ist aber kein primäres Artefakt-Archiv mehr.

Grenzen (bewusst): nur localhost, kein Auth, genau ein Lauf gleichzeitig, keine
Credential-Eingabe über die UI, keine Bearbeitung der Tests. Lauf-Artefakte liegen
unter `cockpit/runs/` (in `.gitignore`). Port überschreibbar via `COCKPIT_PORT`.

```
cockpit/
  server.ts          HTTP-Service (Node-Bordmittel): Katalog, Lauf, SSE, statische Auslieferung
  catalog.ts         Parser für `playwright test --list --reporter=json`
  runArgs.ts         UI-Auswahl -> Playwright-Argumente + env
  report.ts          JSON-Report -> Tabelle + Blocker-Heuristik
  history.ts         Frühere-Testergebnisse-Sortierung + Baseline-Pfade
  cleanup.ts         Testseiten-Erkennung + Pfad-Guard des Aufräum-Tasks
  live-reporter.ts   Playwright-Reporter fürs Live-Log (Start + Ergebnis/Dauer je Test)
  environments.json  Umgebungs-Presets (DEV/TEST)
  categories.json    Tag -> Bereich-Mapping (erweiterbar)
  public/            Frontend (HTML/CSS/JS, kein Build-Step)
```

## Fehleranalyse und KI-Option

Ist in einem Lauf mindestens ein Test fehlgeschlagen, zeigt die Ergebnisseite den Button **Fehleranalyse**. Er öffnet
eine eigene Ansicht (`#/ergebnisse/analyse/<Lauf-ID>`, Zurück-Link oben). Sie ist die einzige Stelle für Ursachen, Bildvergleich, Trace
und KI. Oben stehen eine kurze Einleitung und die **Zusammenfassung** (größte Gruppe, Zahl je Gruppe, Bildvergleiche, gemeinsame Quelle; nur
gezählt, ohne KI). Endet ein über „Ergebnisse“ verfolgter Lauf mit Fehlschlägen, öffnet sich die Ansicht von selbst. Der Schalter dafür
(„Bei Fehlschlägen automatisch die Fehleranalyse öffnen“, Standard an) steht in den Einstellungen unter „Darstellung und Sprache“. Bei alten
Läufen aus der Historie und bei Läufen aus dem Testlotsen springt nichts. Die Ansicht zeigt die fehlgeschlagenen Tests:

- **Ursachengruppen** (regelbasiert, ohne KI): Layout-Abweichung, Seitengröße geändert, Änderung in Kopf- oder
  Fußbereich, Funktionsfehler, Baseline fehlt, Umgebung, Rauschen. Jede Gruppe nennt eine Empfehlung. Die Regeln stehen in
  `cockpit/analysis/rules.json` (Reihenfolge = Priorität, Schwellen und Muster anpassbar, wirkt ohne Neustart).
- **Kennzahlen** je visuellem Fehler: Pixelzahl gegen die Toleranz (300 Pixel), Lage der Abweichung (oben, Mitte, unten), Bereich und
  Bildgrößen. Sie stammen aus Fehlertext und Diff-Bild.
- **Bildvergleich**: Standard ist **nebeneinander** (Baseline erwartet, Aufnahme tatsächlich, jeweils mit Bildgröße; die Unterschiede lassen sich als dritte Spalte dazuschalten). Dazu Schieberegler, Überblenden und Einzelansichten. **Zoom** für alle Darstellungen (− / + in Stufen von 25 bis 400 %, Einpassen, Originalgröße), beide Felder scrollen gemeinsam. Alles per Tastatur bedienbar. Fehlt das erwartete Bild oder lässt es sich nicht laden, steht ein Hinweis statt einer leeren Fläche.

**Ablauf.** Beim Öffnen der Ansicht läuft die regelbasierte Auswertung sofort (lokal, ohne KI, es werden keine Daten versendet). Unter der Zusammenfassung und über den Ursachengruppen steht die Karte **KI-Analyse** mit einem kurzen Einleitungssatz, einem Hinweis, was an welchen Dienst geht, dem Button **KI-Analyse starten** und dem Button **Intensiv analysieren** (Dialog mit Dauer und Datenabfluss, nutzt das KI-Programm des Testlotsen). Erst ein Klick auf einen dieser Buttons befragt die KI; Öffnen der Ansicht, Zusammenfassung und Auto-Sprung senden nichts an eine KI. Ist sie noch nicht eingerichtet, öffnet der Klick zuerst die Einrichtung. Schon gespeicherte KI-Auswertungen des Laufs stehen sofort bereit.

**Bildvergleich im eigenen Fenster.** Jeder Test mit Bildern hat in seiner Kopfzeile (neben dem Prozentwert) „In eigenem Fenster öffnen“, auch im zugeklappten Zustand. Das Fenster zeigt genau diesen Test mit denselben Optionen (nebeneinander, Unterschiede, Schieberegler, Überblenden, Zoom) und Kennzahlen. Es hat keine Kopfleiste und Historie, ist frei in der Größe änderbar und die Bildfläche nutzt die Fensterhöhe (`#/ergebnisse/vergleich/<id>?item=<Test>`). Berechnet wird dafür nur dieser eine Test. Ein zweiter Klick auf denselben Test holt das Fenster nach vorn. Blockiert der Browser das Fenster, erscheint ein Hinweis: Pop-ups für `cockpit.localhost` bzw. `localhost` erlauben.

**KI-Option (zuschaltbar).** Die **Einstellungen** (Zahnrad im Kopf, `#/einstellungen`) haben drei Bereiche: **Darstellung und Sprache** (Theme und Sprache; im Kopf gibt es dafür keine Schalter mehr, die Wahl gilt dauerhaft), **Standardwerte für Testläufe** (zuletzt verwendete Werte oder feste Standardwerte für Ausführung, Tempo, Wiederholungen und Smoketest; „Baselines aktualisieren“ startet dann immer aus) und **KI-Analyse**. Die KI-Karte zeigt die gespeicherten Angaben (Dienst, Adresse, Modell, Schlüssel nur maskiert, Screenshots, Zeitlimit, Einwilligung, Speicherort). **Bearbeiten** öffnet die Einrichtung, **Einwilligung widerrufen** schaltet die KI aus. Beim allerersten Start öffnet sich die Einrichtung von selbst, „Später“ überspringt sie. Nichts davon steht im Code: Voreinstellungen liegen in
`cockpit/analysis/presets.json` und sind erweiterbar.

| Typ | Beispiele | Der Dialog fragt |
|---|---|---|
| Anthropic-API | Claude | Schlüssel, Modell |
| OpenAI-kompatible API | OpenAI, Azure OpenAI, GitHub Models, Ollama, LM Studio, LiteLLM, Gateways | Adresse, Schlüssel (lokal freiwillig), Modell |
| Programm im Terminal (CLI) | Kiro CLI, GitHub Copilot CLI, Cursor Agent, Claude Code, eigener Befehl | Befehl, Argumente |

Zusätzlich: Zeitlimit, optional Screenshots (standardmäßig aus; bei API-Diensten, bei Kiro CLI und bei Claude Code),
**Pflicht-Haken „Intern ist geklärt, dass diese Daten mit KI geteilt werden dürfen“** und der Speicherort der Angaben.

- **Screenshots bei Programmen im Terminal:** Ohne Bilder urteilt die KI nur nach Zahlen und hält fehlende Bilder leicht für
  ein CSS-Problem. Mit dem Haken legt das Cockpit die **ganzen** Screenshots (Baseline, Aufnahme, Unterschiede) der stärksten
  Abweichungen als Dateien in den leeren Temp-Ordner des Programms (höchstens fünf Tests, zusammen höchstens 25 MB, Namen wie
  `t1-baseline.png`). Das Programm liest sie mit seinem Lese-Werkzeug im Arbeitsordner; Schreiben und Shell bleiben gesperrt.
  Danach wird der Ordner gelöscht. Die Bilder gehen an den Dienst hinter dem Programm. Geprüft ist das mit **Kiro CLI**
  (02.12.2026, `kiro-cli` 3.8.1: Lauf vom 01.12. nennt die fehlenden Bilder). **Claude Code** ist nach Dokumentation vorgesehen,
  aber nicht getestet. **Copilot CLI** und **Cursor Agent** bekommen keine Bilder (siehe Hinweis im jeweiligen Eintrag).
- **Regeln für die KI-Antwort (ab 02.12.2026):** Die Antwort richtet sich an Redakteure und Führungskräfte ohne Technikwissen. Der
  Prompt verlangt Alltagssprache, nur belegte Aussagen (kein Erfinden von Ursachen, Seiten oder Zahlen), die Herkunft jeder Aussage
  („Zu sehen“ im Screenshot, „Gemessen“ aus den Zahlen, „Vermutung“ höchstens einmal je Test), keine allgemeinen Prüflisten und höchstens
  drei konkrete nächste Schritte. Feste Gliederung: Das Wichtigste, Was wir gesehen haben, Einordnung (Sicher ein Problem, Unklar,
  Test nicht aussagekräftig), Nächste Schritte. Ohne Screenshots sagt die Antwort das zu Beginn, und die Karte weist vorab darauf hin.
  Bei Funktionstests geht die volle Fehlermeldung mit (z. B. „Wall-Dienst antwortet mit HTTP 500, vorher 200“).
- **Fehlerhafte Bildabrufe:** Visuelle Publish-Tests halten fehlgeschlagene Bildabrufe (Status ab 400, abgebrochene Verbindung;
  Pfad ohne Host und Abfrage) als `failed-requests.json` am fehlgeschlagenen Test fest. Die KI-Analyse nennt sie als Beleg für
  fehlende Bilder. Sie wirken nur für Läufe ab dem 02.12.2026.

- **Datenschutz:** Gesendet werden Testnamen, Fehlermeldungen, Dateipfade der Tests, Kennzahlen und die regelbasierte
  Einschätzung, nur auf Klick auf „Mit KI analysieren“. Lokale Pfade mit Benutzernamen, Zugangsdaten in Adressen und der
  Schlüssel werden vorher entfernt. Ohne Einwilligung für das **aktuelle** Ziel läuft keine Anfrage (der Dienst erzwingt das,
  nicht nur die Oberfläche). Wechseln Dienst, Adresse oder Befehl, erlischt die Einwilligung und der gespeicherte Schlüssel.
  Vor dem Einsatz firmenintern klären, ob diese Daten an den gewählten Dienst gehen dürfen.
- **Speicherort:** Standard ist die `.env` im Projekt (nur `ANALYSIS_*`-Zeilen, alles andere bleibt unverändert, Rechte 600).
  Alternativ ein eigener Pfad im Dialog (merkt sich die ignorierte Zeigerdatei `.cockpit-settings-location`) oder die
  Umgebungsvariable `COCKPIT_SETTINGS_FILE` (legt den Ort fest). Der Dialog warnt, wenn die Datei im Projekt liegt, aber nicht
  in `.gitignore` steht. Auf einem neuen Rechner genügt der Dialog, eine Datei von Hand ist nicht nötig. Die AEM-Zugangsdaten
  bleiben unverändert in der `.env`.
- **Schlüssel** verlassen den Dienst nie (der Browser sieht nur `••••1234`), und er bindet sich an sein Ziel.
- **CLI-Programme** laufen ohne Shell, in einem leeren Temp-Ordner und mit Zeitlimit. Fehlermeldungen und Seiteninhalte sind
  nicht vertrauenswürdig (Prompt-Injection): Der Prompt trennt Daten von der Aufgabe. Trotzdem nur Aufrufe verwenden, die keine
  Werkzeuge freigeben (keine Optionen wie `--trust-all-tools`, `--allow-all`, `--force`).
- **Zugriffsschutz:** Die Einstellungs- und KI-Endpunkte antworten nur auf Anfragen vom eigenen Rechner (Host und Origin
  `localhost`, `127.0.0.1`, `[::1]`, `*.localhost`).
- Die KI-Antwort ist ein Hinweis, keine Feststellung. Gegen Unterschiede und Trace prüfen. Sie erscheint formatiert
  (Überschriften, Listen, Fettdruck).
- **Dauerhaft gespeichert:** Jede KI-Auswertung liegt am Testlauf (`cockpit/runs/<id>/analysis-ai.json`, neueste zuerst, höchstens
  50) mit Zeitpunkt, Dienst, Modell, Bildanzahl und Stand der regelbasierten Auswertung. Die Ansicht zeigt sie in jedem Modus,
  die Historie markiert Läufe mit „n KI-Auswertung(en)“. Löscht man den Lauf, verschwinden sie mit.
- **Download:** „Als Markdown herunterladen“ liefert einen Bericht (`fehleranalyse_<umgebung>_<JJJJMMTT-HHMM>_<id>.md`) mit
  Kopfdaten, **zuerst der neuesten KI-Auswertung** (ältere stehen nicht darin) und danach den Ursachengruppen samt Tabelle als Detail.
  Lokale Pfade sind geschwärzt. Die Sprache
  folgt der Oberfläche.

## Testlotse (Reiter im Cockpit)

Der Reiter „Testlotse“ (mit dem Etikett „KI“, Adresse `#/assistent`) ist der erste Reiter in der Kopfleiste und die Startseite
des Cockpits. Er beantwortet Fragen zu Testläufen in einfacher Sprache, etwa „Was ist im
letzten Lauf passiert?“. Er nutzt die Werkzeuge aus „Agent-Anbindung (MCP)“, startet auf Wunsch Läufe, zeigt ihren Fortschritt
und wertet sie danach aus. Der Reiter wird dabei nicht verlassen.

**Aufbau**
- **Startbild:** Ein leeres Gespräch zeigt „Was möchtest du wissen?“ mit drei Fragen als Karten. Die Eingabe steht darunter und
  hat beim Öffnen den Cursor (nicht, wenn die Tastatur gerade die Reiterleiste bedient).
- **Antworten:** Die Arbeitsschritte des KI-Programms stehen als eingeklappte Zeile „Arbeitsschritte (n)“ in Klartext, nie mit
  Werkzeugnamen (`stepTextKey` in `logic.js`, Texte `chat.step.*`). Fehlgeschlagene oder gesperrte Schritte stehen offen.
- **Bereich „Testlauf“:** Vorschläge und Läufe stehen in einer eigenen Spalte rechts neben dem Gespräch (unter 900 px darüber).
  Ohne Vorschlag fehlt die Spalte. Im Gespräch bleibt nur ein Verweis.
- **KI-Programm:** Die Auswahl und der Hinweis zum Datenabfluss stehen in den Einstellungen (Abschnitt „Künstliche Intelligenz“,
  Karte „Testlotse“). Im Reiter steht nur „KI-Programm: … · ändern“ mit Link dorthin.

**Voraussetzung:** ein KI-Programm auf dem Rechner, auf dem das Cockpit läuft. Erprobt ist Kiro CLI (`kiro-cli`, einmal
`kiro-cli login`). Claude Code (`claude`) ist vorbereitet, aber nicht erprobt (Auswahl zeigt „ungeprüft“). Nicht installierte
Programme sind in der Auswahl gesperrt.

**So funktioniert es**
- Je Gespräch legt das Cockpit einen leeren Arbeitsordner im Temp-Verzeichnis an (`aem-cockpit-chat-<port>/<id>`, je Cockpit
  getrennt; fehlt er, wird er vor der nächsten Nachricht neu angelegt), mit der
  MCP-Konfiguration und einem eigenen Agentenprofil. Je Nachricht startet es das Programm darin (ohne Shell, Zeitlimit 240 s,
  eine Nachricht zugleich). Folgenachrichten setzen das Gespräch fort. „Neues Gespräch“, Wechsel des KI-Programms oder ein
  Neustart des Cockpits beginnen neu, die Ordner werden gelöscht.
- Freigegeben sind nur die MCP-Werkzeuge. Shell und Dateizugriff lehnt das Programm ab (Kiro CLI geprüft).
- **Läufe starten auf zwei Wegen.** Der MCP-Server läuft hier mit `AEM_AGENT_WRITE=propose`: `start_run` übergibt dem
  Cockpit einen Vorschlag (Umgebung, Dateien, Kommandovorschau).
  - Vorschlag: Im Bereich „Testlauf“ erscheint „Lauf starten“. Der Klick startet ihn im Reiter.
  - Direktstart: Bittet der Mensch ausdrücklich darum („Lass den Smoketest auf DEV laufen“), setzt der Agent `explicit`. Ob
    gestartet wird, entscheidet das Cockpit (`decideStart`): nur in einer Nachricht des Menschen, höchstens ein Lauf je
    Nachricht, nur wenn kein Lauf aktiv ist. In automatischen Nachrichten (Auswertung) entsteht immer nur ein Vorschlag.
  - Fehlen Umgebung oder Tests, fragt der Agent zuerst nach.
  - Wiederholen („Lass den letzten Lauf erneut laufen“): Werkzeug `rerun_run` (nur im Assistenten). Es übernimmt genau die
    gespeicherte Auswahl eines Laufs (`originalRequest` in `meta.json`: Einzeltests, Projekte, Filter), `latest` ist der
    neueste beendete Lauf. Capture-Dateien und Firefox bleiben gesperrt.
  - Beide Wege nutzen feste Werte: unsichtbar, ohne Baselines, ein Worker. Die Umgebung kommt aus `environments.json`, nie vom
    Agenten.
- **Fortschritt im Reiter:** Die Karte zeigt Balken, „x von y Tests fertig“, Zähler (bestanden, fehlgeschlagen, übersprungen),
  den laufenden Test (zwischen zwei Tests bleibt der zuletzt gestartete stehen, damit die Karte ruhig bleibt), die Laufzeit
  und „Lauf abbrechen“. Die aufklappbare Liste nennt jeden fertigen Test mit Ergebnis und
  Dauer, bei übersprungenen Tests den Grund aus `test.skip(…)`. Quelle ist das Live-Log (`parseRunProgress` in `logic.js`).
- **Fehlgeschlagene Tests:** Nach einem Lauf mit Fehlern zeigt die Karte nur die Zahlen und die Links zu Ergebnissen und Fehleranalyse.
  Die Liste der Fehlschläge mit Ursache und Bildvergleich steht in der Fehleranalyse (eine Stelle statt zwei).
- **Intensiv-Analyse:** Der Knopf „Intensiv analysieren“ steht auf der Laufkarte (beendeter Lauf mit Fehlern), unter der
  Erstauswertung, bei einer gespeicherten Auswertung und in der Fehleranalyse (dort als Einzelzug ohne Gespräch). Ein Dialog nennt vorher Dauer (einige Minuten, mehr KI-Verbrauch) und
  Datenabfluss. Screenshots gehen nur mit Haken mit (Standard aus, je Start neu, nur bei KI-Programmen mit Bildunterstützung,
  derzeit Kiro CLI). Der Zug ist ein `auto`-Zug mit `mode: 'intensive'` und startet nie einen Lauf. Die Regeln der Analyse
  (`intensivePrompt` in `chat.ts`) hängt der Server an, nicht der Browser. Zeitlimit 600 s statt 240 s. Der Testlotse nutzt
  `get_run_evidence` und, mit Haken, Baseline, Aufnahme und Diff der bis zu 5 stärksten Abweichungen (bis 25 MB). Die Antwort
  trennt „Gemessen“, „Zu sehen“ und „Vermutung“, nennt je Test Ursache, Sicherheit und Beleg und schließt mit „Nicht prüfbar“.
  Gespeichert wird sie immer zusätzlich am Lauf (`mode: 'intensive'`). Sie verursacht deutlich mehr KI-Kosten und ist deshalb
  überall eigens gekennzeichnet: in der Historie als eigener Chip „Intensiv-Analyse“ neben „KI-Auswertung“ (ohne Zahl), in der
  Fehleranalyse bei den gespeicherten Auswertungen („Intensiv“) und im Markdown-Bericht. Ein Klick auf einen Chip öffnet die
  Fehleranalyse des Laufs und klappt die neueste Auswertung dieser Art auf (`#/ergebnisse/analyse/<id>?ai=ai|intensive`).
  - Bilder: Der Server schreibt sie nur für diesen Zug nach `<Gespräch>/evidence/` und gibt Kiro dafür das Lese-Werkzeug
    (`toolsSettings.read.allowedPaths`, absolute Pfade; gesperrt `.kiro/` und `*.json`). Danach löscht er die Bilder und
    schreibt das Profil ohne Lese-Werkzeug zurück. Shell und Schreiben gibt es nicht.
- **Betroffene Tests in jeder Auswertung** (Testlotse, Fehleranalyse, Markdown-Bericht): Das Cockpit verlinkt die Namen der
  fehlgeschlagenen Tests im Text der KI (wörtlich oder mit „…“ statt "…", nur ganze Wörter, nicht in Code). Bildtests führen zum
  Bildvergleich, die übrigen zu ihrer Stelle in der Fehleranalyse (`#/ergebnisse/analyse/<id>?test=<Schlüssel>`, klappt den Test
  auf und hebt ihn rund 2 Sekunden mit Rahmen und Hintergrund hervor; ebenso die Auswertung beim Sprung über die Chips der Historie).
  Darunter steht immer die Liste „Betroffene Tests (n)“ mit Art des Fehlers und Links, auch wenn die KI einen Namen abwandelt.
  Die Ziele baut das Cockpit aus der regelbasierten Analyse, nie die KI (`affectedTests`, `linkTestNames`, `affectedTestsHtml` in
  `logic.js`; im Bericht `linkTestNamesMd` in `analysis/export.ts`). Im Bericht zeigen die Links auf die Cockpit-Adresse
  (`COCKPIT_URL`) und funktionieren nur auf diesem Rechner; das steht dabei.
- **Direktlinks** auf der Karte (öffnen im selben Browser-Tab; mit dem Reiter „Testlotse“ oder der Zurück-Taste ist das Gespräch
  wieder da. Ein neuer Tab hätte einen leeren Speicher und zeigte das Startbild; nur „Bildvergleich“ öffnet ein eigenes
  Fenster ohne Kopfleiste): „Ergebnisse dieses Laufs“
  (`#/ergebnisse/lauf/<id>`, zeigt genau diesen Lauf im Reiter „Ergebnisse“), bei Fehlern „Fehleranalyse mit Bildvergleich“
  (`#/ergebnisse/analyse/<id>`). Die Testliste der Karte hat keine eigenen Links; der Bildvergleich steht in der Fehleranalyse.
- **Nach dem Ende** schickt der Reiter genau einmal eine Auswertungsnachricht (Zugart `auto`). Die Karte zeigt dabei deutlich
  „Der Testlotse wertet das Ergebnis jetzt aus …“, bei einem Fehler „Auswertung erneut anfordern“. Die Auswertung wird
  dauerhaft am Lauf gespeichert (`analysis-ai.json`, Dienst „Assistent (Kiro CLI)“), wie eine KI-Analyse: sichtbar in der
  Fehleranalyse (Link „Gespeicherte Auswertung“ bzw. „Fehleranalyse mit Bildvergleich“), in der Historie und im
  Markdown-Bericht. Der Gesprächsverlauf selbst wird nicht dauerhaft gespeichert.
- **Fragen zu einem Lauf** („Was war im letzten Lauf?“): Der Agent prüft zuerst günstig, ob es eine gespeicherte Auswertung
  gibt (`get_saved_analysis` mit `brief`, nur die neueste, gekürzt). Gibt es eine, verweist er kurz darauf; das Cockpit zeigt
  sie unter der Antwort zum Aufklappen, mit „Erneut auswerten“. Gibt es keine, wertet er aus, und das Cockpit speichert die
  Antwort an genau diesem Lauf („Am Lauf gespeichert“). Welche Läufe gelesen wurden, meldet der MCP-Server
  (`POST /api/chat/reads`), nicht das Modell. Betrifft eine Antwort mehrere Läufe (Vergleich), wird sie nicht gespeichert.
  `latest` meint den neuesten beendeten Lauf. Der Agent erklärt das Ergebnis
  und jeden übersprungenen Test mit seinem Grund. Nach einem **Abbruch** erscheint ein fester Hinweis: Es gibt keinen
  vollständigen Bericht und keine Auswertung (Playwright schreibt beim Abbruch keinen `report.json`, geprüft 04.12.2026).
- **Neuladen (F5):** Gespräch, Läufe und ausstehende Auswertungen liegen in `sessionStorage` (nur dieser Browser-Tab). Ein
  laufender Lauf hängt sich wieder an, ein inzwischen beendeter zeigt seinen Endstand. Nach einem Neustart des Cockpits beginnt
  das Gespräch neu (Hinweis im Reiter).
- Endpunkte (additiv, nur vom eigenen Rechner): `GET /api/chat/engines`, `POST /api/chat` (Felder `message`, `sessionId`,
  `engine`, `lang`, `kind` = `human` | `auto`; NDJSON-Strom: `session`, `tool`, `chunk`, `proposal`, `done` oder `error`),
  `POST /api/chat/proposals` (nur vom MCP-Server; prüft den Vorschlag, startet ihn gegebenenfalls, Antwort
  `{ id, started, runId?, startError? }`), `GET /api/chat/session/:id` (`{ exists }`), `POST /api/chat/reset`.
- Restrisiko Direktstart: Liest der Agent in einer Nachricht des Menschen einen manipulierten Bericht, könnte er einen
  erlaubten Lauf starten. Baselines, Capture-Läufe, sichtbarer Browser und Löschen bleiben immer gesperrt.
- Datenschutz: Nachrichten, Testnamen und Fehlermeldungen gehen an den Dienst hinter dem gewählten Programm. Der Hinweis
  steht im Reiter. Kiro lädt die globalen Steering-Dateien des Nutzers mit, sie beeinflussen den Stil.
- Neuer Motor: Eintrag in `ENGINES` (`cockpit/agent/chat.ts`) mit Dateien und Argumenten. Vorher prüfen, dass Shell und
  Dateizugriff abgelehnt werden, erst dann `verified: true`.

## Agent-Anbindung (MCP)

Ein KI-Agent (Kiro oder jeder andere MCP-Client) kann Testläufe ansehen, Fehler erklären und, wenn freigeschaltet, Läufe
starten. Der MCP-Server `cockpit/agent/mcp.ts` ist nur eine Hülle um das Werkzeugregister `cockpit/agent/tools.ts`. Das Register
ruft das laufende Cockpit (`127.0.0.1`) auf und nutzt dessen Lauflogik. Hintergrund und Entscheidung:
[`docs/AGENT-RECHERCHE.md`](docs/AGENT-RECHERCHE.md).

**Voraussetzung:** Das Cockpit läuft (`npm run cockpit`). Der MCP-Server bindet keinen Netzport (stdio).

**Werkzeuge**

| Werkzeug | Zweck |
| --- | --- |
| `get_status` | läuft gerade ein Lauf? |
| `list_environments` | Umgebungen (Kennung für `start_run`) |
| `list_tests` | Bereiche und Testdateien, mit `file` die einzelnen Tests |
| `list_runs` | letzte Läufe |
| `get_run_report` | Ergebnis eines Laufs (`runId` oder `latest`), standardmäßig nur Probleme, mit Umgebungs-Blocker |
| `get_run_analysis` | regelbasierte Fehleranalyse (Ursachengruppen) |
| `get_run_evidence` | Belege zu einem Lauf: alle fehlgeschlagenen Tests (bis 40) mit voller Meldung, Bildmessungen, Bildabrufen und Verlauf in den letzten 10 Läufen derselben Umgebung (`GET /api/run/:id/evidence`) |
| `get_saved_analysis` | im Cockpit gespeicherte KI-Auswertungen |
| `compare_runs` | zwei Läufe test für test: neu rot, wieder grün, weiter rot (gleiche Ursache?), instabil, nur in einem Lauf (`GET /api/compare-runs`) |
| `get_metric_history` | Verlauf eines Tests über die letzten Läufe einer Umgebung: Zustand, Pixelzahl, Dauer; dieselbe Zahl in jedem Lauf = feste Ursache (`GET /api/metric-history`) |
| `compare_page` | eine Publish-Seite zweimal abrufen und nur die Unterschiede im HTML melden (Token, Zeit, Text, versteckte Felder; `POST /api/probe/compare`, zählt als zwei Abrufe) |
| `get_test_source` | Quelltext eines Tests (`line`) oder Zeilenbereich; nur Testdateien, `fixtures/*.ts` und `playwright.config.ts` (`GET /api/test-source`) |
| `show_image_comparison` | nur im Testlotsen: zeigt den Bildvergleich (Baseline, Aufnahme, Unterschiede) als Karte im Gespräch, auch für instabile Tests (`POST /api/chat/comparisons`, NDJSON-Ereignis `comparison`); liefert nur Messwerte, die KI sieht die Bilder nicht |
| `get_baseline_info` | Stand der Baselines einer Umgebung: Größe, letzte Änderung, erste Aufnahme, Sicherungs-Tags, lokale Abweichung (`GET /api/baseline-info`, nur lesend) |
| `start_run`, `cancel_run` | nur mit `AEM_AGENT_WRITE=1`, immer mit Bestätigung |

**Einrichtung in Kiro:** In `.kiro/settings/mcp.json` des Workspace (Ordner `AEM 6.5 LTS Migration`) oder in der Nutzer-Konfiguration
eintragen. Pfade anpassen:

```json
{
  "mcpServers": {
    "aem-test-automation": {
      "command": "/ABSOLUTER/PFAD/aem-test-automation/node_modules/.bin/tsx",
      "args": ["/ABSOLUTER/PFAD/aem-test-automation/cockpit/agent/mcp.ts"],
      "env": { "AEM_AGENT_WRITE": "0" },
      "disabled": false
    }
  }
}
```

Wichtig: nicht `npm run agent:mcp` als Befehl eintragen, außer mit `npm run --silent` (npm schreibt sonst eine Kopfzeile auf stdout
und stört das Protokoll). Andere Clients (Claude Code, Cursor, Codex) nutzen denselben Befehl in ihrer MCP-Konfiguration.
Wenn Kiro den Server nicht zeigt: Kiro-Panel, Reiter „MCP Servers“, und im Reiter „Output“ „Kiro - MCP Logs“ ansehen.

**Läufe starten (Opt-in):** `AEM_AGENT_WRITE` auf `"1"` setzen. Dann gilt:
- `start_run` nimmt `environment` (Kennung), `files` (Testdateien aus `list_tests`), optional `grep`, `repeatEach` (1 bis 5) und
  `smokeGate`. Jedes andere Feld wird abgelehnt.
- Es gibt kein Werkzeug und keine Option für `--update-snapshots`, Baselines, Referenzen, Capture-Läufe, sichtbaren Browser,
  Aufräumen oder Löschen. Capture-Dateien (Tag `tooling`) und reine Firefox-Dateien sind gesperrt. Es läuft immer nur ein Lauf.
- Bestätigung: Unterstützt der Client Elicitation, fragt er den Menschen direkt. Sonst liefert `start_run` eine Vorschau mit
  `confirmToken` (einmalig, fünf Minuten). Der zweite Aufruf mit nur dem Token startet die gezeigte Anfrage. Grenze: Das Token
  beweist keine menschliche Zustimmung. Ein Client, der Werkzeuge automatisch freigibt, kann es selbst einlösen. Schreibwerkzeuge
  deshalb nur freischalten, wenn der Client Rückfragen stellt.

**Sicherheit und Datenschutz**
- Alle Ausgaben stehen als JSON zwischen `<data>`-Marken (`<` ist maskiert) und sind geschwärzt (Projekt- und Home-Pfad,
  Zugangsdaten in Adressen, Bearer-Tokens, `AEM_PASSWORD`). Prompt-Injection über Fehlertexte ist damit gemindert, nicht ausgeschlossen.
- Der Agent bekommt Testnamen und Fehlermeldungen, keine Bilder und keine Dateien. Sie gehen an den Anbieter des Clients. Die
  Einwilligung der Fehleranalyse (Einstellungen) gilt nur für deren eigenen Aufruf, nicht für den Client.
- Regeln für Agenten: `AGENTS.md`, Abschnitt „Agent-Nutzung“. Kiro lädt zusätzlich `.kiro/steering/aem-testsuite-agent.md`
  (Workspace-Ebene) mit Hinweisen zu Ablauf und Erklärstil.

## Testfälle

Eine lesbare Übersicht aller Testfälle (Vorbedingung, Schritte, erwartetes
Ergebnis) für die Nachweisführung steht in [`docs/TESTFAELLE.md`](docs/TESTFAELLE.md).

## Stabilität / Flakiness

Jeder Flow ist einzeln stabil. Neue Flows wurden mit `--repeat-each=3
--retries=0` geprüft. Beim kompletten Suite-Lauf (mehrere Minuten Dauerlast) kann
die Instanz träge werden und sporadisch einen Test mit Timeout fehlschlagen
lassen (wandernd, kein fester Selektor-Bug). Dafür gibt es Retries: lokal 1,
in CI 2. Das Cockpit markiert Tests, die erst in der Wiederholung grün wurden,
als „instabil" (Tabelle und Historie).

**Timeouts**: Der globale Test-Timeout liegt bei 90s (statt der
Playwright-Standard-30s), weil die mehrstufigen AEM-UI-Flows unter Last länger
brauchen (real bis ~53s beobachtet). Besonders lange Flows erhöhen zusätzlich per
`test.setTimeout(120_000)`.

**„snapshot doesn't exist … writing actual" ist KEIN Fehler im Sinne einer
Regression**: Beim ersten visuellen Lauf einer Umgebung fehlt die Baseline;
Playwright nimmt sie auf und meldet den Lauf rot (Standardverhalten). Einmalig
den Vorher-Stand erzeugen (Cockpit „Baselines aktualisieren" oder
`npm run baseline:visual`, siehe „Vorher-Stand festhalten"), danach
vergleicht der Test grün. Das harte Verhalten ist bewusst beibehalten: Ein
tolerantes „fehlende Baseline = grün" würde eine echte Rendering-Regression
verstecken.

## Offene Punkte / Risiken

- **Playwright-Version**: `package.json` deklariert `^1.49`, getestet mit 1.65.
  Ab neueren Versionen nimmt `--update-snapshots` ein optionales `[mode]`-Argument.
  Skripte und Cockpit nutzen deshalb `--update-snapshots=all`, am Ende der
  Argumente. Ohne Modus gilt `changed`, dann bleiben Baselines mit kleinen echten
  Änderungen unter der Toleranz unverändert.
- **Login-Methode**: `auth.setup.ts` nutzt den Granite-Formular-Login (gegen TEST
  bestätigt). Erzwingt eine Umgebung SSO, muss der Login an den IdP-Flow angepasst
  werden.
- **Komponente**: Default `Verweis` (in der Fraunhofer-Vorlage vorhanden). Bei
  anderer Vorlage `AEM_TEST_COMPONENT` setzen.
- **Publish-Instanz**: Der Replication-Test prüft den Status im Author und die
  Zustellung auf Publish: Nach dem Aktivieren muss die Seite HTTP 200 liefern,
  nach dem Deaktivieren 404, jeweils bis 60 s. Ohne `AEM_PUBLISH_URL` prüft er
  nur den Author-Status.
- **Visuelle Baseline**: derzeit leere Seite; nach Komponenten-Priorisierung mit
  gefüllter Seite erweitern (`shortcut:`-Notiz im Spec).
- **TEST-Referenzen**: Publish-Baselines liegen für DEV und TEST vor (TEST seit
  17.11.2026), inklusive Logo, Sprachwahl und Filterseite (Tags wiederhergestellt,
  siehe AGENTS.md). Der Newsroom sortiert nach Veröffentlichungsdatum. Wird auf
  einer Umgebung neu veröffentlicht, ändert sich seine Trefferliste, dann die
  Newsroom-Baseline neu erzeugen.
- **„Neu starten" alter Läufe**: Läufe von vor der Titel-Vereinheitlichung (11/2026)
  filtern nach den alten Testtiteln. Bei umbenannten Tests findet so ein Lauf
  nichts. Dann die Tests neu auswählen.
- **Cockpit und Publish-URL**: Bis 17.11.2026 setzte die UI keine Publish-URL.
  Publish-Tests auf TEST liefen dadurch gegen DEV-Publish (mit TEST-Baselines).
  Behoben über `publishUrl` je Preset. Ergebnisse früherer UI-Läufe auf TEST mit
  Publish-Tests sind nicht belastbar, neu laufen lassen. „Neu starten" alter Läufe
  nutzt deren gespeichertes Preset und kann noch die alte Publish-URL verwenden.
- **Baselines lokal erzeugt**: Die Baselines entstanden unter macOS. Die CI (Linux)
  rendert Schrift anders und kann abweichen. Vor CI-Nutzung die Baselines im
  CI-Image neu erzeugen.
- **DEV-Author, leere Tags**: Auf dem DEV-Author fehlen die Tags der Seiten (mit
  JET zu klären). TEST ist wiederhergestellt, Nachweis in
  `docs/TEST-tags-wiederhergestellt-20261117.md`. Herkunft und offene Fragen:
  `docs/DEV-tags-analyse-20261118.md`.
- **Tests vom 18.11.2026**: Kopieren, Verschieben, Umbenennen,
  Seiteneigenschaften, Asset-Upload und FAQ befüllen sind seit 19.11.2026 auch
  auf TEST verifiziert und mehrfach wiederholt (`--repeat-each`). Der Fix im
  Kopieren-Test (Warten auf die Spalten-Vorschau) lief bisher nur auf TEST, DEV
  war beim Gegencheck nicht erreichbar (HTTP 503).
- **Vorfall 18.11.2026 (DEV)**: Ein Testlauf hat während der Entwicklung des
  Asset-Tests ein fremdes Asset in `/content/dam/fhgtest` gelöscht. Es ist aus
  TEST wiederhergestellt (nur Datei, alte DEV-Metadaten fehlen). Nachweis und
  Gegenmaßnahmen: `docs/DEV-asset-geloescht-wiederhergestellt-20261118.md`.
- **Leerfelder in den Samples**: Der Dialog-Test meldet leere Felder als Befund
  (z.B. Pflichtfelder im Formular). Fachlich bei FHG klären.
```
