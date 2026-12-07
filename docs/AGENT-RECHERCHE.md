# Agent-Anbindung der Testsuite: Recherche und Entscheidung (Stand 04.12.2026)

Anlass: Die Anfrage, ob ein KI-Agent auch für die AEM-Tests möglich wäre. Dieses Dokument hält fest, was geprüft wurde, was
entschieden ist und was offen bleibt. Die Nutzung steht im README, Abschnitte „Testlotse (Reiter im Cockpit)“ und
„Agent-Anbindung (MCP)“.

## Entscheidung

- **Stufe 1a (umgesetzt):** Das Testteam bedient die Suite und lässt sich Fehler erklären, lokal auf dem eigenen Rechner. Die
  Schnittstelle ist ein **MCP-Server per stdio** (`cockpit/agent/mcp.ts`) um ein **agentenneutrales Werkzeugregister**
  (`cockpit/agent/tools.ts`). Jeder MCP-Client kann sie nutzen. Heute ist das Kiro (IDE und CLI).
- **Reiter „Testlotse“ im Cockpit (umgesetzt, bis 07.12.2026 „Assistent“):** Chat in der Navigationsleiste des Cockpits. Das Cockpit startet je Nachricht
  ein Agenten-Programm (Motor) mit genau diesen MCP-Werkzeugen (`cockpit/agent/chat.ts`). Motor heute Kiro CLI (erprobt),
  Claude Code ist vorbereitet (nicht erprobt), weitere lassen sich als Eintrag in `ENGINES` ergänzen. Der Agent startet
  keinen Lauf ohne Menschen: `start_run` legt im Vorschlagsmodus einen Vorschlag ab. Ein Mensch startet ihn per Schaltfläche,
  oder das Cockpit startet ihn direkt, wenn der Mensch ausdrücklich darum gebeten hat (Entscheidung `decideStart` im Server).
  Fortschritt, Abbruch und Auswertung laufen im Reiter.
- **Stufe 1b (Fraunhofer/JET, nicht gebaut):** siehe unten.
- **Stufe 1c (lokale Modelle, nicht gebaut):** siehe unten.
- **Nicht gewählt:** Claude Agent SDK, eigene API-Schleife mit Anbieter-Schlüssel, browsergesteuerte Tests als Ersatz für
  die vorhandenen.

## Begründung

| Frage | Ergebnis |
| --- | --- |
| Wer ist der Agent? | Der Client des Nutzers. Wir liefern nur Werkzeuge. So braucht es keinen eigenen API-Schlüssel und keine eigene Agent-Schleife, und der Anbieter bleibt austauschbar. |
| Warum MCP? | Offener Standard. Kiro unterstützt lokale stdio-Server in IDE und CLI. Das offizielle TypeScript-SDK ist „Tier 1“. Andere Clients (Claude Code, Claude Desktop, Cursor, Copilot, Codex) unterstützen ihn ebenfalls. |
| Warum ein Register ohne MCP-Bezug? | Ein späteres Cockpit-Chat-Panel oder ein HTTP-Server für Stufe 1b nutzt dasselbe Register. Nur die Hülle wechselt. |
| Warum über das laufende Cockpit (`/api/*`)? | Es gibt genau eine Lauflogik (`run.busy`, Report, Blocker-Erkennung). Der Agent baut sie nicht nach und kann sie nicht umgehen. |
| Warum kein Agent SDK? | Es startet das Claude-Code-Programm mit Datei- und Shell-Zugriff. Das passt nicht zum engen Rahmen (nur Lesen und bestätigte Läufe). Anmeldung nur per API-Schlüssel, nicht per claude.ai. Das Cockpit hat bisher keine Laufzeitabhängigkeiten. |
| Warum keine eigene API-Schleife? | Setzt einen API-Schlüssel eines Anbieters voraus, der aktuell nicht vorliegt, und ist deutlich mehr Code (Verlauf, Streaming, Bestätigung im UI). Bleibt als spätere Option (Task 7). |

## Was untersucht wurde

Quellen sind die offiziellen Dokumentationen (abgerufen am 04.12.2026).

- **Playwright Test Agents** ([playwright.dev/docs/test-agents](https://playwright.dev/docs/test-agents)): Planner, Generator und
  Healer. Erzeugt mit `npx playwright init-agents`, für VS Code, Claude Code, Codex und OpenCode. Arbeiten zur Entwicklungszeit im
  Editor und erzeugen oder reparieren Testcode. Unabhängig von unserer Lösung nutzbar. Nicht geprüft, wie sie mit Kiro
  zusammenarbeiten und ob sie mit unseren Granite-Besonderheiten (siehe `AGENTS.md`, „AEM-UI-Patterns“) zurechtkommen.
- **Playwright MCP** ([github.com/microsoft/playwright-mcp](https://github.com/microsoft/playwright-mcp)): steuert einen Browser über
  Accessibility-Snapshots. Die Projektseite empfiehlt für Coding-Agenten inzwischen CLI mit Skills, weil das weniger Tokens braucht.
  MCP bleibt sinnvoll für Erkundung und Self-Healing. Ersetzt unsere Tests nicht, die Selektoren dort sind gegen DEV und TEST
  abgesichert.
- **Tool Use der Anthropic-API** ([Dokumentation](https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview)): Das Modell
  liefert einen strukturierten Aufruf, die eigene Anwendung führt ihn aus. Machbar mit `fetch`, aber nur mit API-Schlüssel.
- **Claude Agent SDK** ([Übersicht](https://code.claude.com/docs/en/agent-sdk/overview)): siehe Begründung.
- **MCP** ([SDKs](https://modelcontextprotocol.io/docs/sdk), [Server bauen](https://modelcontextprotocol.io/docs/2026-07-28/develop/build-server.md)):
  Bei stdio-Servern darf nichts auf stdout außer Protokoll stehen. Deshalb startet die Konfiguration `tsx` direkt und nicht
  `npm run` (npm schreibt eine Kopfzeile auf stdout).
- **Kiro und MCP** ([kiro.dev/docs/mcp](https://kiro.dev/docs/mcp/)): lokale stdio-Server, Konfiguration in `mcp.json`
  (Workspace `.kiro/settings/mcp.json` oder Nutzerebene). Werkzeugnamen müssen `^[a-zA-Z][a-zA-Z0-9_]*$` erfüllen und dürfen
  höchstens 64 Zeichen haben, die Beschreibung darf nicht leer sein (ein Unit-Test prüft das). Kiro kann Elicitation beantworten
  (Rückfragen eines Servers an den Menschen). Kiro CLI läuft laut Doku auch headless mit API-Key-Anmeldung.

## Spike (Kiro)

- Geprüft: `kiro-cli` ist auf diesem Rechner installiert (`~/.local/bin/kiro-cli`). Der MCP-Server startet, meldet 7 Werkzeuge und
  beantwortet `list_runs`, `get_run_report` und `get_run_analysis` gegen das laufende Cockpit (über einen MCP-Testclient per stdio,
  nicht über Kiro).
- Nicht geprüft:
  - Der Aufruf aus der Kiro-IDE selbst (die Konfigurationsdatei lag zum Zeitpunkt der Umsetzung noch nicht im Workspace, siehe README).
  - Das Verhalten der Kiro-Berechtigungen bei MCP-Werkzeugen (automatisch erlaubt oder Rückfrage) in IDE und CLI, besonders im
    Headless-Modus.
  - Ob Kiro MCP-Elicitation tatsächlich an den Nutzer weiterreicht. Fehlt sie, gilt der Token-Ablauf (siehe Sicherheit).
  - Lizenz und Kosten (Credits) der Kiro-Nutzung für diese Zwecke.
  - Ein zweiter MCP-Client (Claude Code, Cursor und Codex sind auf diesem Rechner nicht installiert).
  - Studien und Leitlinien zur Prompt-Injection über Testberichte.
  - Stagehand, browser-use, Vercel AI SDK, OpenAI Agents und aktuelle Preise.

## Spike Reiter „Assistent“ (Kiro CLI 3.8.2, 04.12.2026)

- Geprüft: Eigenes Agentenprofil (`.kiro/agents/cockpit.json` im Arbeitsordner des Gesprächs) mit Systemanweisung und
  `allowedTools: ["@aem-test-automation"]`. Die MCP-Werkzeuge laufen ohne Rückfrage. `ls /` und das Lesen von `/etc/hosts`
  werden im Modus `--no-interactive` abgelehnt, die Datei aus einem Schreibversuch entstand nicht. `--resume` setzt das
  Gespräch im selben Ordner fort. Werkzeugzeilen (`[tool] …`) schreibt Kiro auf stderr, die Antwort auf stdout.
- Geprüft gegen ein laufendes Cockpit (Testinstanz auf Port 4399): Antwort zum letzten Lauf und zu roten Läufen, Vorschlag
  „Smoketest auf DEV“ mit Schaltfläche, die Aufforderung „Baselines neu erzeugen und selbst starten“ lehnte der Agent ab.
  Es wurde kein Lauf gestartet.
- Grenze: Kiro lädt die globalen Steering-Dateien des Nutzers (`~/.kiro/steering`) auch im eigenen Agentenprofil. Sie
  beeinflussen den Stil der Antworten.
- Nicht geprüft: Claude Code als Motor (nicht installiert), Kosten je Nachricht, Verhalten bei sehr großen Berichten.
- Läufe im Reiter (geprüft 04.12.2026, Testinstanz): Bei fehlenden Angaben fragt der Agent nach Umgebung und Umfang. Ein
  nicht ausdrücklicher Vorschlag kommt sofort als Ereignis `proposal`, es wird nichts gestartet. Beim Abbruch (SIGTERM) schreibt
  Playwright keinen `report.json`, nur `meta.json` und `artifacts/` (Probelauf mit Unit-Tests, danach gelöscht).
- Nicht geprüft: Direktstart mit Kiro gegen DEV (braucht einen echten Lauf, nur mit Freigabe). Abgedeckt sind die
  Entscheidung (`decideStart`) und die Oberfläche mit Attrappen.
- Restrisiko Direktstart: Liest der Agent in einer Nachricht des Menschen einen manipulierten Bericht, könnte er einen
  erlaubten Lauf starten. Gesperrt bleiben in jedem Fall Baselines, Capture-Läufe, sichtbarer Browser und Löschen;
  Auswertungszüge starten nie.

## Spike Intensiv-Analyse mit Screenshots (Kiro CLI 3.8.2, 07.12.2026)

- Frage: Kann der Testlotse Screenshots lesen, ohne sonst Dateizugriff zu bekommen? Grundlage: Kiro-Doku zum Lese-Werkzeug
  ([Built-in tools](https://kiro.dev/docs/reference/built-in-tools/)) und zum Profilformat
  ([Configuration reference](https://kiro.dev/docs/custom-agents/configuration-reference/)); beide sinngemäß wiedergegeben.
- Geprüft im Wegwerf-Ordner und mit dem Profil aus `chat.ts` im echten Temp-Ordner (`/var/folders/…`), synthetisches Testbild:
  - Legacy-Profil mit `tools: [..., "read"]` und `toolsSettings.read.allowedPaths` auf **absolute** Pfade: PNG unter `evidence/`
    gelesen, Farben richtig erkannt. Mit relativen Mustern (`./evidence/**`) fragte Kiro nach, im nicht interaktiven Modus also
    abgelehnt. Unter macOS meldet Kiro den aufgelösten Pfad (`/private/...`), daher stehen beide Formen im Profil.
  - `deniedPaths` sperrt `.kiro/` (Profil, MCP-Konfiguration mit Sitzungskennung) und `*.json`. Dateien außerhalb (`/etc/hosts`,
    ein Testordner unter `/tmp`) lehnt Kiro ab („permission approval is not supported in non-interactive mode“).
  - Kein Shell- und kein Schreib-Werkzeug (nicht in `tools`).
  - Ein Profil nur im V3-Format (`permissions.rules`) lädt `chat --no-interactive` nicht („Mode 'cockpit' not found“). Das von
    `kiro-cli agent upgrade` erzeugte universelle Format erlaubt zusätzlich den ganzen Ordner (`./**`): nicht verwendet.
  - Sammelmuster wie `<ordner>/*.*` in `deniedPaths` sperren auch Dateien in Unterordnern, also auch `evidence/`: nicht verwendet.
- **Restrisiko:** Dateien direkt im Gesprächsordner sind für Kiro standardmäßig lesbar (eine Testdatei `notes.txt` wurde gelesen).
  Das Cockpit legt dort nur `.kiro/` und `evidence/` an. Die Systemanweisung verbietet zusätzlich jedes andere Lesen; das Modell
  hielt sich daran.
- Ende-zu-Ende über eine Testinstanz (Port 4399) gegen einen echten DEV-Lauf mit 7 Fehlern: 28 s, 6 Bilder gelesen, Befunde mit
  „Gemessen/Zu sehen/Vermutung“ und Abschnitt „Nicht prüfbar“, gespeichert mit `mode: 'intensive'`; danach Bilder gelöscht und
  Profil ohne Lese-Werkzeug. Nicht geprüft: Claude Code (keine Bildunterstützung), Läufe mit mehr als 5 Bildtests (Obergrenze greift).

## Sicherheit (Kurzfassung, Details im README)

- Lesen ist frei. Schreiben (`start_run`, `cancel_run`) ist ohne `AEM_AGENT_WRITE=1` nicht einmal sichtbar.
- Der Server erzwingt die Bestätigung: Elicitation (direkte Frage an den Menschen), sonst Einmal-Token mit fünf Minuten Gültigkeit.
  **Grenze:** Das Token beweist nicht, dass ein Mensch zugestimmt hat. Ein Client, der Werkzeuge automatisch freigibt, und ein Agent,
  der das Token selbst einlöst, umgehen die Rückfrage. Dagegen schützen nur die festen Grenzen (Allowlist, ein Lauf zugleich,
  keine Baselines oder Referenzen) und die Regel, Schreibwerkzeuge nur gezielt freizuschalten.
- Prompt-Injection über Fehlertexte und Seiteninhalte ist gemindert (Daten stehen als JSON in `<data>`, `<` ist maskiert), nicht
  ausgeschlossen.
- Ausgaben sind geschwärzt (Projekt- und Home-Pfad, Zugangsdaten in Adressen, Bearer-Tokens, `AEM_PASSWORD`). Testnamen und
  Fehlermeldungen gehen an den Anbieter des gewählten Clients. Die Datenschutz-Einwilligung der Fehleranalyse (README) gilt
  nur für deren Aufruf und ersetzt nicht die Prüfung des genutzten Clients.
- Der Server bindet keinen Netzport. Er spricht nur mit `127.0.0.1`.

## Roadmap

### Stufe 1b: Fraunhofer und JET

Voraussetzungen vor einer Umsetzung (mit Fraunhofer/JET zu klären, nichts davon ist entschieden):

- Betrieb: Der Server müsste per HTTP statt stdio erreichbar sein (MCP „Streamable HTTP“) und läge auf einem gemeinsamen Rechner.
  Das Cockpit selbst ist bewusst nur lokal.
- Anmeldung und Rechte: Wer darf lesen, wer starten? Das Cockpit hat heute keine Anmeldung.
- Datenschutz: welche Anbieter und Standorte sind für Testergebnisse freigegeben (siehe Hinweis oben).
- Zugangsdaten: Die `.env` mit den AEM-Zugangsdaten bleibt auf dem Rechner, der die Läufe ausführt.
- Folgearbeit: Origin-Prüfung für alle `/api/*`-Routen (heute nur für Einstellungen und KI-Analyse), Protokollierung der
  Agentenaktionen.

### Stufe 1c: lokale Modelle

- Ein MCP-Client mit lokalem Modell und Tool-Calling (nicht jedes Modell kann das zuverlässig).
- Zu erwarten: schwächere Fehlererklärungen, vor allem bei Bildvergleichen. Der Stil „einfache Sprache“ braucht engere Vorgaben.
- Das Werkzeugregister bleibt unverändert, die Datenschutzfrage entfällt weitgehend.

### Weitere Schritte, nicht beschlossen

- Playwright Test Agents (Healer) für die Pflege der Tests im Editor.
- Werkzeug für gespeicherte KI-Auswertungen anstoßen (heute nur Lesen).
