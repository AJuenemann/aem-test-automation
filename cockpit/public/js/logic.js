// Reine Logik des Cockpits (ohne DOM). Lässt sich unter Node testen
// (tests/unit/cockpit-ui-logic.spec.ts).
import { t, tn, hasKey, locale } from './i18n.js';

/** Theme aus gespeicherter Wahl und Systemeinstellung. */
export function resolveTheme(stored, prefersDark) {
  if (stored === 'light' || stored === 'dark') return stored;
  return prefersDark ? 'dark' : 'light';
}

/**
 * Sprache aus gespeicherter Wahl und Systemsprache: de* -> Deutsch, sonst Englisch.
 * `languages` entspricht navigator.languages (erster Eintrag zählt).
 */
export function resolveLang(stored, languages) {
  if (stored === 'de' || stored === 'en') return stored;
  const first = String((languages && languages[0]) || '').toLowerCase();
  return first === 'de' || first.startsWith('de-') ? 'de' : 'en';
}

export function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/**
 * Eindeutiger Schlüssel eines Tests. Datei:Zeile reicht nicht: datengetriebene
 * Tests (mehrere test(...) aus einer Schleife) teilen sich Datei und Zeile.
 */
export function testKey(file, line, title) {
  return `${file}:${line}:${title}`;
}

/** Gehört der Katalogeintrag zum Bereich „Firefox" (läuft nur im Projekt firefox)? */
export function isFirefoxEntry(test) {
  return (test.projects || []).length === 1 && test.projects[0] === 'firefox';
}
/**
 * Auswahl-Schlüssel eines Katalogeintrags. Ein Test, der auch in Firefox läuft, steht zweimal im Katalog (unter seiner
 * Bereich und unter „Firefox"); beide haben dieselbe Datei, Zeile und denselben Titel, werden aber getrennt gewählt.
 */
export function selectionKey(test) {
  return testKey(test.file, test.line, test.title) + (isFirefoxEntry(test) ? '#firefox' : '');
}
/** Firefox-Tests und andere Tests lassen sich nicht in einem Lauf mischen (jedes Projekt liefe sonst alle Tests). */
export function mixesFirefox(tests) {
  const firefox = tests.filter(isFirefoxEntry).length;
  return firefox > 0 && firefox < tests.length;
}
/**
 * Lauf-Anforderung aus Ergebniszeilen (gefilterte Tests erneut starten). Login (setup) und Zeilen ohne
 * Datei oder Zeile fallen weg; Wiederholungen (--repeat-each, Retries) zählen einmal.
 */
export function rerunRequestFromRows(rows) {
  const seen = new Set();
  const tests = [];
  const projects = new Set();
  for (const r of rows) {
    if (r.project === 'setup' || !r.file || typeof r.line !== 'number') continue;
    if (r.project) projects.add(r.project);
    const key = testKey(r.file, r.line, r.title);
    if (seen.has(key)) continue;
    seen.add(key);
    tests.push({ file: r.file, line: r.line, title: r.title });
  }
  const list = [...projects];
  return { tests, projects: list, mixesFirefox: list.includes('firefox') && list.length > 1 };
}

/** Lauf mit gespeicherter Testauswahl (sonst nichts zu wiederholen). */
const hasSelection = (run) => {
  const o = run?.originalRequest;
  return !!o && ((o.tests?.length || 0) > 0 || (o.projects?.length || 0) > 0);
};

/**
 * Plan für „Neu starten" und „Gefilterte Tests erneut starten": Umgebung und Einstellungen kommen nur aus den
 * gespeicherten Läufen, nie aus der Oberfläche (bewusst kein UI-Parameter). `updateSnapshots` ist immer false.
 * Umgebung: zuerst `environmentId`, sonst das Label, sonst nicht auflösbar (Lauf wird übersprungen).
 * Läufe ohne `settings` lassen sich nicht wiederholen und nicht mit anderen mischen.
 * @returns {{ runnable: object[], skippedNoSelection: number, skippedNoEnv: number, noSettings: number, blocked: null|'mixedSettings'|'noSettings'|'mixedProfile', request?: object }}
 */
export function rerunPlan(runs, environments) {
  const byLabel = (r) => { const m = environments.filter((e) => e.label === r.environment); return m.length === 1 ? m[0] : undefined; };
  const resolve = (r) => (r.environmentId && environments.find((e) => e.id === r.environmentId)) || byLabel(r);
  const withSel = runs.filter(hasSelection);
  const resolved = withSel.map((run) => ({ run, env: resolve(run) }));
  const R = resolved.filter((x) => x.env);
  const plan = {
    runnable: R.map((x) => x.run),
    skippedNoSelection: runs.length - withSel.length,
    skippedNoEnv: withSel.length - R.length,
    noSettings: R.filter((x) => !x.run.settings).length,
    blocked: null,
  };
  if (plan.noSettings) {
    plan.blocked = plan.noSettings < R.length ? 'mixedSettings' : 'noSettings';
    return plan;
  }
  if (!R.length) return plan;
  const profile = ({ run, env }) => {
    const s = run.settings;
    const from = s.baselineFrom && s.baselineFrom !== env.env ? s.baselineFrom : '';
    return JSON.stringify([env.id, !!s.headed, s.slowMo || 0, !!s.smokeGate, from]);
  };
  if (new Set(R.map(profile)).size > 1) {
    plan.blocked = 'mixedProfile';
    return plan;
  }
  const { env, run: first } = R[0];
  const seen = new Set();
  const tests = [];
  for (const { run } of R) {
    for (const t of run.originalRequest.tests || []) {
      const key = testKey(t.file, t.line, t.title);
      if (!seen.has(key)) { seen.add(key); tests.push(t); }
    }
  }
  const projects = [...new Set(R.flatMap(({ run }) => run.originalRequest.projects || []))];
  // grep nur übernehmen, wenn genau ein Lauf einen hat.
  const greps = R.map(({ run }) => run.originalRequest.grep).filter(Boolean);
  const s = first.settings;
  plan.request = {
    environment: env,
    headed: !!s.headed,
    slowMo: s.slowMo,
    smokeGate: !!s.smokeGate,
    baselineFrom: s.baselineFrom && s.baselineFrom !== env.env ? s.baselineFrom : undefined,
    workers: 1,
    updateSnapshots: false,
    tests: tests.length ? tests : undefined,
    projects: projects.length ? projects : undefined,
    grep: greps.length === 1 ? greps[0] : undefined,
  };
  return plan;
}

/** Hinweise zum Plan als `{ key, n, plural }` (Reihenfolge: Sperrgrund, ohne Umgebung, ohne Testauswahl). */
export function rerunHint(plan) {
  const out = [];
  if (plan.blocked === 'mixedProfile' || plan.blocked === 'mixedSettings') out.push({ key: `history.rerun.${plan.blocked}` });
  if (plan.blocked === 'noSettings') out.push({ key: 'history.rerun.noSettings', n: plan.noSettings, plural: true });
  if (plan.skippedNoEnv) out.push({ key: 'history.rerun.noEnv', n: plan.skippedNoEnv, plural: true });
  if (plan.skippedNoSelection) out.push({ key: 'history.rerun.skipped', n: plan.skippedNoSelection });
  return out;
}

/** Erlaubte Umgebungen aus den Tags `env:<id>`. Leer = überall. */
export function allowedEnvsOf(test) {
  return (test.tags || [])
    .filter((t) => t.startsWith('env:'))
    .map((t) => t.slice('env:'.length));
}

/** true, wenn der Test in der gewählten Umgebung laufen darf. */
export function isTestAllowed(test, env) {
  const allowed = allowedEnvsOf(test);
  if (allowed.length === 0) return true;
  return env ? allowed.includes(env.env) : true;
}

/** Nur Unit-Tests gewählt: kein Browser nötig. */
export function isUnitOnly(testCount, projects) {
  return testCount > 0 && projects.length > 0 && projects.every((p) => p === 'unit');
}

/** Passt der Test zum Suchbegriff (Name, Suite, Datei, Bereich, Tags)? */
export function testMatches(test, file, group, term) {
  if (!term) return true;
  const haystack = [test.title, test.titleEn, file.label, file.labelEn, file.file, group.label, group.labelEn, ...(test.tags || [])]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return haystack.includes(term);
}

const FAIL_STATES = new Set(['failed', 'timedOut', 'interrupted']);

/** Statusart einer Ergebniszeile: failed | flaky | skipped | passed. */
export function statusKind(row) {
  if (FAIL_STATES.has(row.status)) return 'failed';
  if (row.status === 'skipped') return 'skipped';
  if (row.status === 'passed' && row.flaky) return 'flaky';
  return 'passed';
}

const SEVERITY = { failed: 0, flaky: 1, skipped: 2, passed: 3 };
export const severityOf = (row) => SEVERITY[statusKind(row)];

/** Lesbare Kurzbezeichnung für einen Level-Tag. */
export function levelLabel(level) {
  if (level && hasKey(`level.${level}`)) return t(`level.${level}`);
  return level || t('level.other');
}

/**
 * Gruppiert Ergebniszeilen nach Bereich. Gruppen mit Fehlschlägen stehen oben,
 * innerhalb einer Gruppe stehen Fehlschläge vor instabilen, übersprungenen und
 * bestandenen Tests. Die Ursprungsreihenfolge bleibt bei gleichem Rang erhalten.
 */
export function groupRows(rows) {
  const groups = new Map();
  rows.forEach((row, index) => {
    const label = levelLabel(row.level);
    if (!groups.has(label)) groups.set(label, { label, rows: [], counts: { failed: 0, flaky: 0, skipped: 0, passed: 0 }, first: index });
    const g = groups.get(label);
    g.rows.push({ row, index });
    g.counts[statusKind(row)]++;
  });
  const out = [...groups.values()];
  for (const g of out) {
    g.rows.sort((a, b) => severityOf(a.row) - severityOf(b.row) || a.index - b.index);
    g.rows = g.rows.map((r) => r.row);
    g.worst = g.rows.length ? severityOf(g.rows[0]) : 3;
  }
  out.sort((a, b) => a.worst - b.worst || a.first - b.first);
  return out;
}

/** Kernaussage eines Laufs. */
export function headline(summary, status) {
  if (status === 'cancelled') return t('headline.cancelled');
  if (!summary) return '';
  const passed = summary.passed || 0;
  const failed = summary.failed || 0;
  const skipped = summary.skipped || 0;
  const total = summary.total ?? passed + failed + skipped;
  if (total === 0) return t('headline.none');
  if (failed > 0) return tn('headline.failed', total, { failed, total });
  if (passed === total) return total === 1 ? t('headline.single') : t('headline.all', { total });
  return t('headline.some', { passed, total });
}

/** Zahl mit einer Nachkommastelle in der Schreibweise der aktiven Sprache (1,5 / 1.5). */
const oneDecimal = (n) =>
  new Intl.NumberFormat(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(n);

export function fmtDuration(ms) {
  if (ms < 1000) return `${ms} ms`;
  return `${oneDecimal(ms / 1000)} s`;
}

/** m:ss für laufende Zeitangaben. */
export function fmtClock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function fmtSize(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${oneDecimal(bytes / 1024)} KB`;
  return `${oneDecimal(bytes / 1024 / 1024)} MB`;
}

export const slowmoLabel = (ms) => (hasKey(`slowmo.${ms}`) ? t(`slowmo.${ms}`) : `${ms} ms`);

/** Name des Browsers, wenn er vom Standard (Chromium) abweicht. Sonst leer. */
export const browserFromProjects = (projects) => (projects?.includes('firefox') ? 'Firefox' : '');
/** Kurztext der Lauf-Einstellungen. Leer bei älteren Läufen ohne Einstellungen. */
export function runSettingsLabel(s) {
  if (!s) return '';
  const parts = s.browser ? [s.browser] : [];
  parts.push(s.headed ? t('settings.headed', { tempo: slowmoLabel(s.slowMo) }) : t('settings.headless'));
  if (s.repeatEach > 1) parts.push(t('sum.repeat', { n: s.repeatEach }));
  if (s.smokeGate) parts.push(t('settings.smokeGate'));
  if (s.updateSnapshots) parts.push(t('settings.snapshots'));
  if (s.baselineFrom) parts.push(t('settings.baselineFrom', { env: s.baselineFrom.toUpperCase() }));
  return parts.join(', ');
}

/**
 * Auswahl-Text, den der Server in meta.json schreibt („3 Test(s)“, „2 Datei(en)“, „alle“), in der
 * aktiven Sprache. Anderer Text (z. B. Projektnamen) bleibt, wie er ist.
 */
function storedSelection(selection) {
  const tests = /^(\d+) Test\(s\)$/.exec(selection || '');
  if (tests) return tn('count.tests', Number(tests[1]));
  const files = /^(\d+) Datei\(en\)$/.exec(selection || '');
  if (files) return tn('run.files', Number(files[1]));
  if (selection === 'alle') return t('run.all');
  return selection || '';
}

/** Lesbares Label für die Testauswahl eines Laufs (max. 3 Dateien, Rest als „+N"). */
export function runSelectionLabel(run) {
  const tests = run.originalRequest?.tests;
  const projects = run.originalRequest?.projects;
  const specFiles = run.originalRequest?.files;
  // Tests vor Dateien vor Projekten: Vorschläge des Testlotsen tragen Dateien UND Projekte (sonst stünde dort „Alle Tests (chromium)“).
  const paths = tests?.length ? tests.map((x) => x.file) : specFiles;
  if (paths?.length) {
    const files = [...new Set(
      paths.map((p) => (p || '').split('/').pop().replace(/\.(spec|test)\.[cm]?[jt]sx?$/i, '')),
    )].filter(Boolean);
    if (!files.length) return storedSelection(run.selection) || '—';
    const shown = files.slice(0, 3).join(', ');
    return files.length > 3 ? `${shown} (+${files.length - 3})` : shown;
  }
  if (projects?.length) {
    const meaningful = projects.filter((p) => p !== 'setup');
    return meaningful.length ? t('run.all.projects', { projects: meaningful.join(', ') }) : t('run.all');
  }
  return storedSelection(run.selection) || '—';
}

/**
 * Bereiche der Tests eines Laufs, z. B. „Komponenten (L2)". `fileToGroup` bildet
 * Testdatei auf Bereichs-Label ab (aus dem Katalog). Leer, wenn sich nichts zuordnen lässt
 * (ältere Läufe, ausgeblendete Bereiche wie Unit): dann gilt `runSelectionLabel`.
 */
export function runAreaLabel(run, fileToGroup) {
  const req = run.originalRequest;
  // Testlotsen-Vorschläge tragen nur Dateien, keine Einzeltests.
  const tests = req?.tests?.length ? req.tests : (req?.files || []).map((file) => ({ file }));
  if (!tests.length) return '';
  // Firefox-Läufe: Die Dateien stehen auch im Bereich ihres Chrome-Tests, gewählt wurde aber „Firefox".
  const browser = browserFromProjects(run.originalRequest?.projects);
  if (browser) return browser;
  const labels = [...new Set(tests.map((t) => fileToGroup.get(t.file)).filter(Boolean))];
  if (!labels.length) return '';
  const shown = labels.slice(0, 2).join(', ');
  return labels.length > 2 ? `${shown} (+${labels.length - 2})` : shown;
}

/** Kernaussage eines Laufs für die Historie (wie in der Detailansicht). */
export function runHeadline(run) {
  return headline(run.summary, run.status) || (run.status === 'running' ? t('headline.running') : run.status || '');
}

const sameDay = (a, b) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

export function dayLabel(date, now = new Date()) {
  if (sameDay(date, now)) return t('day.today');
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(date, yesterday)) return t('day.yesterday');
  return date.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'long' });
}

/**
 * Läufe (neueste zuerst) nach Monat und Tag gruppieren. Der aktuelle Monat ist
 * aufgeklappt. Die Reihenfolge der Eingabe bleibt erhalten.
 */
export function groupRunsByMonthDay(runs, now = new Date()) {
  const months = new Map();
  for (const run of runs) {
    const d = new Date(run.startedAt);
    const monthKey = `${d.getFullYear()}-${d.getMonth()}`;
    if (!months.has(monthKey)) {
      months.set(monthKey, {
        key: monthKey,
        label: d.toLocaleString(locale(), { month: 'long', year: 'numeric' }),
        open: d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth(),
        runs: [],
        days: new Map(),
      });
    }
    const m = months.get(monthKey);
    m.runs.push(run);
    const dayKey = `${monthKey}-${d.getDate()}`;
    if (!m.days.has(dayKey)) m.days.set(dayKey, { key: dayKey, label: dayLabel(d, now), runs: [] });
    m.days.get(dayKey).runs.push(run);
  }
  return [...months.values()].map((m) => ({ ...m, days: [...m.days.values()] }));
}

// --- Kontrast (WCAG 2.x), nur für den Token-Test -----------------------------
function channel(v) {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
export function luminance(hex) {
  const h = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}
export function contrastRatio(hexA, hexB) {
  const [a, b] = [luminance(hexA), luminance(hexB)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}

// --- Fehleranalyse -------------------------------------------------------------
/** Adresse der Analyse-Ansicht eines Laufs. */
export const analysisHash = (runId, focus = '') => `#/ergebnisse/analyse/${runId}${focus ? `?ai=${focus}` : ''}`;

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/**
 * Optional `?ai=ai|intensive`: springt zur neuesten KI-Auswertung bzw. Intensiv-Analyse (Chips in der Historie).
 * Optional `?test=<Schlüssel>`: klappt diesen Test in der Fehleranalyse auf (Links aus Auswertungen).
 */
const ANALYSIS_HASH = new RegExp(`^#/ergebnisse/analyse/(${UUID})/?(?:\\?ai=(ai|intensive)|\\?test=([^?#]+))?$`, 'i');
const COMPARE_HASH = new RegExp(`^#/ergebnisse/vergleich/(${UUID})\\?item=(.+)$`, 'i');

/** Adresse eines bestimmten Laufs im Reiter „Ergebnisse“ (Link aus dem Assistenten). */
export const runHash = (runId) => `#/ergebnisse/lauf/${runId}`;
const RUN_HASH = new RegExp(`^#/ergebnisse/lauf/(${UUID})/?$`, 'i');
/** Lauf-ID aus `#/ergebnisse/lauf/<id>`; leer bei anderen Hashes. */
export function runFromHash(hash) {
  const m = RUN_HASH.exec(hash || '');
  return m ? m[1].toLowerCase() : '';
}

/** Lauf-ID aus `#/ergebnisse/analyse/<id>`; leer, wenn der Hash eine andere Ansicht meint. */
export function analysisRunFromHash(hash) {
  const m = ANALYSIS_HASH.exec(hash || '');
  return m ? m[1].toLowerCase() : '';
}

/** Adresse eines Tests in der Fehleranalyse (`itemKey` = Schlüssel aus der Analyse). */
export const analysisTestHash = (runId, itemKey) => `#/ergebnisse/analyse/${runId}?test=${encodeURIComponent(itemKey)}`;

/** Schlüssel des Tests aus `…?test=<Schlüssel>`; leer, wenn keiner angegeben oder die Kodierung ungültig ist. */
export function analysisTestFromHash(hash) {
  const m = ANALYSIS_HASH.exec(hash || '');
  if (!m?.[3]) return '';
  try { return decodeURIComponent(m[3]); } catch { return ''; }
}

/**
 * Zusammenfassung der regelbasierten Analyse (ohne KI, nur Zählen): Zahl der Fehlschläge, Gruppen (Reihenfolge wie in der
 * Analyse, `count` je Gruppe), Zahl der Bildvergleiche, größte Gruppe (`top`, bei Gleichstand die erste) und, wenn deren Tests
 * eine gemeinsame Quelle haben, `shared` ({ n, source, visual }). Leere Gruppen zählen nicht.
 */
export function analysisSummary(analysis) {
  const groups = (analysis?.groups || []).filter((g) => g.items?.length).map((g) => ({
    classId: g.classId,
    count: g.items.length,
    ...(g.sharedSignature ? { shared: g.sharedSignature } : {}),
  }));
  const visual = (analysis?.groups || []).reduce((n, g) => n + (g.items || []).filter((i) => i.visual).length, 0);
  const top = groups.reduce((best, g) => (!best || g.count > best.count ? g : best), null);
  const sig = top?.shared;
  return {
    failed: Number(analysis?.failed) || 0,
    groups: groups.map(({ classId, count }) => ({ classId, count })),
    visual,
    top: top ? { classId: top.classId, count: top.count } : null,
    shared: sig ? { n: sig.count, source: sharedSource(sig.signature), visual: String(sig.signature).startsWith('visual:') } : null,
  };
}

/**
 * Springt die Ergebnisansicht nach dem Laufende zur Fehleranalyse? Nur wenn der Schalter an ist, der Lauf mit Fehlschlägen
 * endete (nicht abgebrochen, kein Blocker), der Nutzer ihn über „Ergebnisse“ gestartet hat und dort noch ist.
 * Reine Entscheidung, kein KI-Aufruf.
 */
export function shouldAutoOpenAnalysis({ status, failed, hash, navigated, blocker, enabled }) {
  return !!enabled && !!navigated && !blocker && status === 'failed' && Number(failed) > 0 && hash === '#/ergebnisse';
}

/** Schalter „Nach einem Lauf mit Fehlschlägen die Fehleranalyse öffnen“: gespeichert als 'on' | 'off', Standard an. */
export const parseAutoAnalysis = (raw) => raw !== 'off';

/** Sendetaste im Testlotsen: 'enter' (Enter sendet) | 'button' (nur die Schaltfläche sendet) | null (noch nicht gewählt). */
export const parseChatSend = (raw) => (raw === 'enter' || raw === 'button' ? raw : null);

/**
 * Fehlgeschlagene Tests eines Laufs mit Linkzielen (Testlotse, Fehleranalyse): jeder Test führt zu seiner Stelle in der
 * Fehleranalyse (`href`), Bildtests mit Baseline und Aufnahme zusätzlich zum Bildvergleich (`compare`, eigenes Fenster).
 * Ein Eintrag je Test (Wiederholungen zählen einmal). Die Ziele baut das Cockpit, nie die KI.
 */
export function affectedTests(analysis, runId) {
  const seen = new Set();
  const out = [];
  for (const g of analysis?.groups || []) {
    for (const i of g.items || []) {
      if (!i.title || seen.has(i.title)) continue;
      seen.add(i.title);
      out.push({
        title: i.title,
        ...(i.titleEn ? { titleEn: i.titleEn } : {}),
        classId: i.classId || g.classId || '',
        href: analysisTestHash(runId, i.key || i.title),
        ...(i.visual && i.attachments?.expected && i.attachments?.actual ? { compare: compareHash(runId, i.key) } : {}),
      });
    }
  }
  return out;
}

/** Muster für einen Namen als ganzes Wort (kein Buchstabe oder keine Ziffer direkt davor oder danach). */
const wholeWord = (v) => new RegExp(`(?<![\\p{L}\\p{N}])${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'gu');

/** Schreibweisen eines Testnamens, wie eine KI ihn zitiert: wörtlich und mit deutschen bzw. typografischen Anführungszeichen. */
function nameVariants(name) {
  const s = String(name || '');
  if (!s) return [];
  const quoted = (open, close) => s.replace(/"([^"]*)"/g, `${open}$1${close}`);
  return [...new Set([s, quoted('„', '“'), quoted('“', '”'), quoted('»', '«')])];
}

/**
 * Verlinkt in der gerenderten KI-Antwort (HTML aus `renderMarkdown`, Text schon maskiert) die Namen der fehlgeschlagenen
 * Tests: Bildtests zum Bildvergleich (eigenes Fenster), die übrigen zu ihrer Stelle in der Fehleranalyse. Längere Namen
 * zuerst, jede Stelle nur einmal verlinkt. Ein abgewandelter Name bleibt Text (dafür gibt es die Liste darunter).
 */
export function linkTestNames(html, tests) {
  let out = String(html || '');
  const targets = [];
  const variants = (tests || []).flatMap((x) => [x.title, x.titleEn].filter(Boolean).flatMap(nameVariants).map((v) => ({ v: esc(v), x })))
    .filter((e) => e.v.length >= 4)
    .sort((a, b) => b.v.length - a.v.length);
  for (const { v, x } of variants) {
    if (!out.includes(v)) continue;
    const mark = `\u0001${targets.push({ v, x }) - 1}\u0001`;
    const word = wholeWord(v);
    // Nur Text zwischen Tags ersetzen: nie in Tags, in `code` oder schon gesetzten Platzhaltern, nur ganze Wörter.
    let inCode = false;
    out = out.split(/(<[^>]*>)/).map((part) => {
      if (part.startsWith('<')) { if (/^<code\b/i.test(part)) inCode = true; else if (/^<\/code>/i.test(part)) inCode = false; return part; }
      return inCode ? part : part.replace(word, mark);
    }).join('');
  }
  return out.replace(/\u0001(\d+)\u0001/g, (_, n) => {
    const { v, x } = targets[Number(n)];
    return x.compare
      ? `<a class="link test-link" href="${esc(x.compare)}" target="_blank" rel="noopener">${v}</a>`
      : `<a class="link test-link" href="${esc(x.href)}">${v}</a>`;
  });
}

const svgIcon = (name) => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;

/**
 * Liste „Betroffene Tests“ unter einer Auswertung (unabhängig davon, wie die KI die Tests nennt). `labels`: title (mit {n}),
 * compare, more (mit {n}), moreHref, className(classId). `lang`: Anzeige englischer Namen, sonst die deutschen (lang="de").
 */
export function affectedTestsHtml(tests, labels, { max = 10, lang = 'de' } = {}) {
  const list = tests || [];
  if (!list.length) return '';
  const fill = (s, n) => String(s).replace('{n}', String(n));
  const rows = list.slice(0, max).map((x) => {
    const en = lang === 'en' && x.titleEn;
    const name = `<a class="link" href="${esc(x.href)}"${en ? '' : ' lang="de"'}>${esc(en ? x.titleEn : x.title)}</a>`;
    const kind = x.classId && labels.className ? `<span class="muted"> · ${esc(labels.className(x.classId))}</span>` : '';
    const cmp = x.compare ? ` <a class="link" href="${esc(x.compare)}" target="_blank" rel="noopener">${esc(labels.compare)}${svgIcon('external')}</a>` : '';
    return `<li>${svgIcon('x')}<span>${name}${kind}${cmp}</span></li>`;
  }).join('');
  const more = list.length > max
    ? `<p class="hint">${labels.moreHref ? `<a class="link" href="${esc(labels.moreHref)}">${esc(fill(labels.more, list.length - max))}</a>` : esc(fill(labels.more, list.length - max))}</p>`
    : '';
  return `<div class="affected-tests"><p class="affected-title"><strong>${esc(fill(labels.title, list.length))}</strong></p><ul>${rows}</ul>${more}</div>`;
}

/** Ziel innerhalb der Analyse-Ansicht: `ai` (neueste KI-Auswertung), `intensive` (neueste Intensiv-Analyse) oder leer. */
export function analysisFocusFromHash(hash) {
  const m = ANALYSIS_HASH.exec(hash || '');
  return m?.[2] ? m[2].toLowerCase() : '';
}

/** Gespeicherte Auswertung, zu der ein Chip springt: die neueste der jeweiligen Art (Liste ist neueste zuerst). */
export function focusEntry(saved, focus) {
  if (!focus) return undefined;
  return (saved || []).find((e) => (focus === 'intensive' ? e.mode === 'intensive' : e.mode !== 'intensive'));
}

/** Adresse des einzelnen Bildvergleichs eines Tests (für ein eigenes Fenster). `itemKey` ist der Schlüssel aus der Analyse. */
export const compareHash = (runId, itemKey) => `#/ergebnisse/vergleich/${runId}?item=${encodeURIComponent(itemKey)}`;

/** { runId, itemKey } aus `#/ergebnisse/vergleich/<id>?item=<Schlüssel>`; null bei anderen Hashes. */
export function compareFromHash(hash) {
  const m = COMPARE_HASH.exec(hash || '');
  if (!m) return null;
  try {
    return { runId: m[1].toLowerCase(), itemKey: decodeURIComponent(m[2]) };
  } catch {
    return null; // ungültige Prozent-Kodierung
  }
}

/** Anteil (0..1) als Prozent: 20 %, 6,5 %, unter 0,1 % als „<0,1 %“. */
export function fmtPercent(ratio) {
  const fmt = (v, digits) =>
    new Intl.NumberFormat(locale(), { style: 'percent', minimumFractionDigits: 0, maximumFractionDigits: digits }).format(v);
  if (ratio > 0 && ratio < 0.001) return `<${fmt(0.001, 1)}`;
  return fmt(ratio, ratio >= 0.1 ? 0 : 1);
}

/** Streifen mit dem größten Anteil der Abweichung: { band, share } oder null. */
export function dominantBand(bands) {
  if (!bands) return null;
  const [band, share] = Object.entries(bands).sort((a, b) => b[1] - a[1])[0] || [];
  return share > 0 ? { band, share } : null;
}

/**
 * Darstellungen des Bildvergleichs, die mit den vorhandenen Bildern möglich sind.
 * Nebeneinander, Schieberegler und Überblenden brauchen Baseline und Aufnahme.
 */
/** Zoomstufen des Bildvergleichs in Prozent der Feldbreite; 100 = Einpassen. */
export const ZOOM_STEPS = [25, 50, 75, 100, 150, 200, 300, 400];

/** Nächste Zoomstufe: dir = +1 (größer) oder -1 (kleiner). Bleibt an den Enden stehen. `pct` darf zwischen den Stufen liegen. */
export function stepZoom(pct, dir) {
  const i = ZOOM_STEPS.findIndex((s) => s >= pct);
  const at = i === -1 ? ZOOM_STEPS.length - 1 : i;
  const exact = ZOOM_STEPS[at] === pct;
  const next = dir > 0 ? (exact ? at + 1 : at) : at - 1;
  return ZOOM_STEPS[Math.max(0, Math.min(ZOOM_STEPS.length - 1, next))];
}

export function compareModes(att) {
  const modes = [];
  if (att.expected && att.actual) modes.push('side', 'slider', 'fade');
  if (att.diff) modes.push('diff');
  if (att.expected) modes.push('expected');
  if (att.actual) modes.push('actual');
  return modes;
}

/** Quelle einer gemeinsamen Signatur ohne technisches Präfix. */
export const sharedSource = (signature) => signature.replace(/^visual:\s*/, '');

// --- Einrichtung der KI-Analyse --------------------------------------------------
/** Standardadresse von Anthropic, wenn das Feld leer bleibt (wie im Dienst, siehe cockpit/settings.ts). */
export const ANTHROPIC_DEFAULT_URL = 'https://api.anthropic.com';

/** Läuft die Adresse auf dem eigenen Rechner? Dann bleiben die Daten hier. */
export function isLoopbackUrl(value) {
  try {
    const h = new URL(value).hostname;
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1' || h.endsWith('.localhost');
  } catch { return false; }
}

/** Art einer Voreinstellung für die Gruppierung: api | local | cli. */
export function presetKind(preset) {
  if (preset.type === 'cli') return 'cli';
  return isLoopbackUrl(preset.baseUrl || '') ? 'local' : 'api';
}

/** Ziel, an das Daten gehen. Muss mit `targetOf` in cockpit/settings.ts übereinstimmen (Test gleicht beide ab). */
export function analysisTarget(provider, baseUrl, cliCommand) {
  if (provider === 'cli') return `cli|${(cliCommand || '').trim()}`;
  const url = ((baseUrl || '').trim() || (provider === 'anthropic' ? ANTHROPIC_DEFAULT_URL : '')).replace(/\/+$/, '').toLowerCase();
  return `${provider}|${url}`;
}

/** Argumente: eines pro Zeile, Leerzeilen entfallen. */
export const argsFromText = (text) => String(text || '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '');
export const argsToText = (args) => (args || []).join('\n');

/**
 * Prüft die Eingaben des Einrichtungsdialogs. Gibt den Schlüssel der ersten Meldung zurück
 * (`setup.validation.*`) oder '' bei gültigen Angaben. Der Dienst prüft zusätzlich selbst.
 */
export function validateSetup(f) {
  if (f.type === '') return f.locationCustom && !String(f.locationPath || '').trim() ? 'setup.validation.path' : '';
  if (f.type === 'cli') {
    if (!String(f.cliCommand || '').trim()) return 'setup.validation.command';
  } else {
    if (!String(f.baseUrl || '').trim() && f.type === 'openai') return 'setup.validation.url';
    if (f.keyRequired && !String(f.apiKey || '').trim() && !(f.hasStoredKey && !f.clearKey)) return 'setup.validation.key';
    if (!String(f.model || '').trim()) return 'setup.validation.model';
  }
  if (!f.consent) return 'setup.validation.consent';
  if (f.locationCustom && !String(f.locationPath || '').trim()) return 'setup.validation.path';
  return '';
}

/** Änderung für `PUT /api/settings/analysis` aus den Eingaben des Dialogs. */
export function buildSetupPatch(f) {
  if (f.type === '') {
    return { provider: '', preset: '', consent: false, setup: 'done', ...locationPatch(f) };
  }
  const patch = {
    provider: f.type,
    preset: f.preset,
    timeoutSec: Number(f.timeoutSec) || undefined,
    consent: !!f.consent,
    setup: 'done',
    ...locationPatch(f),
  };
  if (f.type === 'cli') {
    return { ...patch, cliCommand: f.cliCommand.trim(), cliArgs: argsFromText(f.cliArgsText), sendImages: !!f.imageFiles && !!f.sendImages };
  }
  return {
    ...patch,
    baseUrl: String(f.baseUrl || '').trim(),
    authStyle: f.authStyle === 'api-key' ? 'api-key' : 'bearer',
    model: String(f.model || '').trim(),
    sendImages: !!f.sendImages,
    ...(f.clearKey ? { clearApiKey: true } : {}),
    ...(String(f.apiKey || '').trim() ? { apiKey: String(f.apiKey).trim() } : {}),
  };
}

function locationPatch(f) {
  if (!f.locationChanged) return {};
  return { location: { path: f.locationCustom ? String(f.locationPath).trim() : null } };
}

// --- Markdown der KI-Antwort anzeigen ---------------------------------------------
/** Inline-Auszeichnung auf bereits maskiertem Text: `code`, **fett**, *kursiv*. Kein HTML aus der Quelle. */
function mdInline(escaped) {
  return escaped.split('`').map((part, i, all) => {
    // Ein Backtick ohne Gegenstück bleibt Text.
    if (i % 2 === 1 && i < all.length - 1) return `<code>${part}</code>`;
    const text = i % 2 === 1 ? `\`${part}` : part;
    return text
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*\w])\*([^*\s][^*\n]*?)\*(?![*\w])/g, '$1<em>$2</em>');
  }).join('');
}

/**
 * Kleiner, sicherer Markdown-Renderer für die KI-Antwort: Überschriften, Absätze, verschachtelte Listen,
 * **fett**, *kursiv*, `code`, Trennlinie. Der Text wird zuerst maskiert; Links, Bilder und HTML gibt es nicht.
 */
export function renderMarkdown(source) {
  const lines = String(source || '').replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
  const out = [];
  const stack = []; // offene Listen: { indent, tag }
  let para = [];
  const flushPara = () => {
    if (para.length) out.push(`<p>${para.map((l) => mdInline(esc(l))).join('<br>')}</p>`);
    para = [];
  };
  const closeTo = (indent) => {
    while (stack.length && stack[stack.length - 1].indent > indent) out.push(`</li></${stack.pop().tag}>`);
  };
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) { flushPara(); continue; }
    const item = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    const indent = line.length - line.trimStart().length;
    if (item) {
      flushPara();
      const tag = /\d/.test(item[2]) ? 'ol' : 'ul';
      closeTo(indent);
      const top = stack[stack.length - 1];
      if (top && top.indent === indent && top.tag === tag) out.push('</li><li>');
      else {
        if (top && top.indent === indent) out.push(`</li></${stack.pop().tag}>`); // Listenart wechselt
        out.push(`<${tag}><li>`);
        stack.push({ indent, tag });
      }
      out.push(mdInline(esc(item[3])));
      continue;
    }
    if (stack.length && indent > 0) { out.push(`<br>${mdInline(esc(line.trim()))}`); continue; } // Folgezeile eines Punkts
    closeTo(-1);
    const h = /^(#{1,6})\s+(.*)$/.exec(line.trim());
    if (h) { flushPara(); const lv = Math.min(h[1].length + 2, 6); out.push(`<h${lv}>${mdInline(esc(h[2]))}</h${lv}>`); continue; }
    if (/^([-*_])\1{2,}$/.test(line.trim())) { flushPara(); out.push('<hr>'); continue; }
    para.push(line.trim());
  }
  flushPara();
  closeTo(-1);
  return out.join('');
}

// --- Einstellungen: Sprache und Standardwerte der Testläufe -------------------------
/** Feste Sprachwahl aus den Einstellungen: 'de' | 'en' gilt dauerhaft, sonst null (Systemsprache, Kopfschalter nur bis zum Neustart). */
export const fixedLang = (pref) => (pref === 'de' || pref === 'en' ? pref : null);

export const SLOWMO_STEPS = [0, 500, 1500, 3000];
export const DEFAULT_RUN_DEFAULTS = { use: 'last', mode: 'headless', slowMo: 0, repeatEach: 1, smokeGate: false };

/** Gespeicherte Standardwerte prüfen; Ungültiges fällt auf den Standard. */
export function parseRunDefaults(raw) {
  const d = raw && typeof raw === 'object' ? raw : {};
  const repeat = Math.floor(Number(d.repeatEach));
  return {
    use: d.use === 'fixed' ? 'fixed' : 'last',
    mode: d.mode === 'headed' ? 'headed' : 'headless',
    slowMo: SLOWMO_STEPS.includes(Number(d.slowMo)) ? Number(d.slowMo) : 0,
    repeatEach: repeat >= 1 && repeat <= 20 ? repeat : 1,
    smokeGate: d.smokeGate === true,
  };
}

/** Weicht das Formular vom gespeicherten Stand ab? Verglichen wird nach der Prüfung (ungültige Eingaben = Standard). */
export function runDefaultsChanged(saved, form) {
  const a = parseRunDefaults(saved);
  const b = parseRunDefaults(form);
  return Object.keys(a).some((k) => a[k] !== b[k]);
}

/**
 * Standardwerte auf den Zustand anwenden, wenn sie gelten sollen (`use: 'fixed'`). „Baselines aktualisieren“
 * und „Baselines anderer Umgebung“ starten dann immer aus: Sie schreiben bzw. vergleichen gegen etwas anderes
 * und dürfen nie unbemerkt aus einem früheren Lauf übernommen werden. Gibt true zurück, wenn etwas angewendet wurde.
 */
export function applyRunDefaults(state, defaults) {
  if (defaults.use !== 'fixed') return false;
  state.mode = defaults.mode;
  state.slowMo = defaults.mode === 'headed' ? defaults.slowMo : 0;
  state.options.repeatEach = defaults.repeatEach;
  state.options.smokeGate = defaults.smokeGate;
  state.options.updateSnapshots = false;
  state.options.baselineOther = false;
  return true;
}

// --- Assistent (Chat-Tab) -------------------------------------------------------------
/**
 * Trennt die Ausgabe des Agenten-Programms in Antworttext und Werkzeugzeilen. Kiro CLI schreibt z. B.
 * `[tool] Running: @server/list_runs`, `[tool] status: Completed` und `[denied] …`. Ein Werkzeug je Aufruf, Zustand
 * running | ok | failed | denied.
 */
export function splitAgentOutput(raw) {
  const tools = [];
  const answer = [];
  // Überlegungen des Agenten (`<thinking>…</thinking>`, auch noch unvollständig beim Streamen) gehören nicht in die Antwort.
  const thoughts = [];
  raw = String(raw || '').replace(/<thinking>([\s\S]*?)(<\/thinking>|$)/gi, (_, body) => { thoughts.push(body.trim()); return ''; });
  const nameOf = (s) => (/@[\w.-]+\/([\w-]+)/.exec(s) || [])[1] || s.replace(/^Running:\s*/, '').trim();
  for (const line of String(raw || '').split('\n')) {
    const m = /^\[(tool|denied)\]\s*(.*)$/.exec(line.trim());
    if (!m) { answer.push(line); continue; }
    const rest = m[2];
    if (m[1] === 'denied') {
      const last = tools[tools.length - 1];
      if (last && last.state === 'running') last.state = 'denied'; else tools.push({ name: '', state: 'denied' });
      continue;
    }
    const st = /^status:\s*(Completed|Failed)\b:?\s*(.*)$/i.exec(rest);
    if (st) {
      const name = st[2] ? nameOf(st[2]) : '';
      const hit = [...tools].reverse().find((x) => (x.state === 'running' || x.state === 'denied') && (!name || x.name === name));
      // Ein abgelehnter Aufruf bleibt „abgelehnt“, auch wenn danach „Failed“ folgt.
      if (hit?.state === 'running') hit.state = /^completed$/i.test(st[1]) ? 'ok' : 'failed';
      continue;
    }
    if (/^Running:/i.test(rest)) tools.push({ name: nameOf(rest), state: 'running' });
  }
  return { answer: answer.join('\n').trim(), tools, thoughts: thoughts.filter(Boolean).join('\n\n') };
}

const STEP_TOOLS = ['get_status', 'list_environments', 'list_tests', 'list_runs', 'get_run_report', 'get_run_analysis',
  'get_run_evidence', 'get_saved_analysis', 'list_known_issues', 'get_known_issue', 'probe_url', 'compare_page', 'get_metric_history', 'compare_runs', 'get_test_source', 'get_baseline_info', 'show_image_comparison', 'propose_issue', 'rerun_run', 'start_run', 'cancel_run'];

/**
 * Textschlüssel des Klartexts für einen Werkzeugnamen („Arbeitsschritt“ in der Oberfläche). Toleriert Präfixe wie
 * `@server/`, `server___` oder `server.`; unbekannte Namen ergeben den allgemeinen Text, nie den Rohnamen.
 */
export function stepTextKey(name) {
  const n = String(name || '');
  const hit = STEP_TOOLS.find((s) => n === s || ['/', '_', '.', ':'].some((c) => n.endsWith(`${c}${s}`)));
  return `chat.step.${hit || 'other'}`;
}

/**
 * Lauf-Anforderung aus einem Vorschlag des Agenten. Die Umgebung kommt aus den eigenen Presets (nie eine URL vom
 * Agenten). Feste Werte: unsichtbar, keine Baselines, ein Worker. Unbekannte Umgebung: null.
 */
export function proposalRequest(proposal, environments) {
  const environment = (environments || []).find((e) => e.id === proposal?.environment);
  const tests = Array.isArray(proposal?.tests) ? proposal.tests : [];
  const files = Array.isArray(proposal?.files) ? proposal.files : [];
  if (!environment || (files.length === 0 && tests.length === 0)) return null;
  return {
    environment,
    ...(tests.length ? { tests: tests.map((x) => ({ ...x })) } : { files: [...files] }),
    projects: [...(proposal.projects || [])],
    grep: proposal.grep || undefined,
    repeatEach: Number(proposal.repeatEach) >= 1 ? Number(proposal.repeatEach) : 1,
    smokeGate: proposal.smokeGate === true,
    headed: false,
    slowMo: 0,
    workers: 1,
    updateSnapshots: false,
  };
}

/** Zerlegt einen NDJSON-Puffer in fertige Objekte; der unvollständige Rest bleibt im Puffer. */
export function takeNdjson(buffer) {
  const parts = buffer.split('\n');
  const rest = parts.pop() ?? '';
  const items = [];
  for (const p of parts) {
    if (!p.trim()) continue;
    try { items.push(JSON.parse(p)); } catch { /* defekte Zeile überspringen */ }
  }
  return { items, rest };
}

// Ergebnis-Kürzel des Live-Reporters (cockpit/live-reporter.ts, deutsch unabhängig von der Oberfläche) und Dauer
// („1.2s“ oder „1m 05s“).
// Umlaute als Escape: das sind Suchmuster für die Reporter-Ausgabe, keine Anzeigetexte.
const PROGRESS_RESULT = '(✓|✘ Timeout|✘|\u2013 \u00fcbersprungen|⊘ abgebrochen) (\\d+(?:\\.\\d)?s|\\d+m \\d{2}s)';
const PROGRESS_END = new RegExp(`\\s{2}${PROGRESS_RESULT}$`);
const PROGRESS_ARROW = new RegExp(`^\\s*↳ ${PROGRESS_RESULT} · (.*)$`);
const PROGRESS_STATUS = { '✓': 'passed', '✘': 'failed', '✘ Timeout': 'failed', '\u2013 \u00fcbersprungen': 'skipped', '⊘ abgebrochen': 'interrupted' };

/**
 * Fortschritt eines Laufs aus dem Live-Log. Liefert Gesamtzahl, fertige Tests, Zähler, den laufenden Test, die Liste
 * der Tests (Titel, Suite, Status, Dauer, bei Übersprungenen der Grund) und den Endstatus der Schlusszeile.
 * Eine Wiederholung (Retry) ersetzt das vorige Ergebnis desselben Tests, `--repeat-each` zählt jeden Durchlauf.
 */
export function parseRunProgress(log) {
  const text = String(log || '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  const items = [];
  let total = 0;
  let finished = '';
  let lastSkipped = null;
  let lastFinished = null;
  const finish = (item, mark, duration) => {
    item.status = PROGRESS_STATUS[mark] || 'failed';
    item.duration = duration;
    item.retrying = false;
    item.pending = false;
    lastSkipped = item.status === 'skipped' ? item : null;
    lastFinished = item;
  };
  lines.forEach((raw, i) => {
    let line = raw;
    // Letzte Zeile ohne Umbruch: ein halb geschriebenes Ergebnis zählt noch nicht.
    if (i === lines.length - 1 && !text.endsWith('\n')) {
      const tail = /\s{2}[✓✘–⊘].*$/.exec(line);
      if (tail && !PROGRESS_END.test(line)) line = line.slice(0, tail.index);
    }
    const run = /^Running (\d+) tests?\b/.exec(line);
    if (run) { total = Number(run[1]); return; }
    const end = /^[✓✘] Lauf (\w+) nach\b/.exec(line.trim());
    if (end) { finished = end[1]; return; }
    const start = /^\[\d+\/\d+\] (.*)$/.exec(line);
    if (start) {
      let rest = start[1];
      const result = PROGRESS_END.exec(rest);
      if (result) rest = rest.slice(0, result.index);
      const retry = /\s\(Wiederholung \d+\)$/.test(rest);
      rest = rest.replace(/\s\(Wiederholung \d+\)$/, '');
      const key = rest;
      const parts = rest.replace(/(\s@\S+)+$/, '').split(' › ');
      if (/^\[[^\]]+\]$/.test(parts[0])) parts.shift(); // Projekt
      if (/:\d+:\d+$/.test(parts[0] || '')) parts.shift(); // Datei:Zeile:Spalte
      let item = retry ? [...items].reverse().find((x) => x.key === key) : null;
      // Wiederholung: Das bisherige Ergebnis zählt weiter, bis das neue feststeht (sonst springt „fertig“ zurück).
      if (item) { item.retrying = true; item.pending = true; }
      else {
        item = { key, title: parts[parts.length - 1] || rest, suite: parts.slice(0, -1).join(' › '), status: 'running', duration: '' };
        items.push(item);
      }
      lastSkipped = null;
      if (result) finish(item, result[1], result[2]);
      return;
    }
    const arrow = PROGRESS_ARROW.exec(line);
    if (arrow) {
      const running = [...items].reverse();
      const busy = (x) => x.status === 'running' || x.retrying;
      const item = running.find((x) => busy(x) && x.title === arrow[3]) || running.find(busy);
      if (item) finish(item, arrow[1], arrow[2]);
      return;
    }
    // Der Reporter kündigt eine Wiederholung an, bevor sie startet: der Fehlschlag ist noch nicht das Ergebnis.
    if (/^\s+Wiederholung folgt$/.test(line)) { if (lastFinished) lastFinished.pending = true; return; }
    const reason = /^\s+Grund: (.*)$/.exec(line);
    if (reason && lastSkipped) { lastSkipped.reason = reason[1].trim(); lastSkipped = null; }
  });
  const count = (s) => items.filter((x) => x.status === s).length;
  const current = finished ? null : [...items].reverse().find((x) => x.status === 'running' || x.retrying);
  const done = items.filter((x) => x.status !== 'running').length;
  return {
    total: Math.max(total, items.length),
    done,
    passed: count('passed'),
    failed: count('failed'),
    skipped: count('skipped'),
    interrupted: count('interrupted'),
    current: current ? current.title : '',
    // `retryPending`: Fehlschlag, auf den noch eine Wiederholung folgt (nur der Live-Stand wertet es aus, `liveRunView`).
    items: items.map(({ key: _key, retrying: _retrying, pending, ...rest }) => (pending ? { ...rest, retryPending: true } : rest)),
    finished,
  };
}

/**
 * Anzeigemodell des Live-Stands aus `parseRunProgress`: `failing` (mindestens ein Test fehlgeschlagen), `percent` und
 * `items` mit Fehlschlägen zuerst, dann dem laufenden Test, dann den übrigen in Reihenfolge des Laufs (stabil).
 */
export function liveRunView(progress) {
  const p = progress || {};
  // Ein Fehlschlag mit anstehender Wiederholung gilt als „wird wiederholt“ (Status `retrying`): weder fehlgeschlagen noch fertig, bis das Ergebnis feststeht.
  const items = (p.items || []).map((x) => (x.retryPending && x.status === 'failed' ? { ...x, status: 'retrying', duration: '' } : x));
  const rank = (x) => (x.status === 'failed' ? 0 : x.status === 'running' || x.status === 'retrying' ? 1 : 2);
  const sorted = items.map((x, i) => ({ x, i })).sort((a, b) => rank(a.x) - rank(b.x) || a.i - b.i).map(({ x }) => x);
  const pending = (p.items || []).filter((x) => x.retryPending && x.status === 'failed').length;
  const failed = (p.failed || 0) - pending;
  const done = (p.done || 0) - pending;
  const total = p.total || 0;
  return {
    failing: failed > 0,
    failed,
    done,
    percent: total ? Math.min(100, Math.round((done / total) * 100)) : 0,
    current: p.current || '',
    items: sorted,
  };
}

/** Fortschritt aus einem fertigen Bericht (`/api/run/:id/report`), z. B. nach dem Neuladen. Login zählt nicht. */
export function progressFromReport(report) {
  const rows = (report?.rows || []).filter((r) => r.project !== 'setup');
  const statusOf = (s) => (s === 'passed' ? 'passed' : s === 'skipped' ? 'skipped' : s === 'interrupted' ? 'interrupted' : 'failed');
  const items = rows.map((r) => ({
    title: r.title, suite: r.suite || '', status: statusOf(r.status),
    duration: `${(Math.max(0, Number(r.durationMs) || 0) / 1000).toFixed(1)}s`, ...(r.skipReason ? { reason: r.skipReason } : {}),
  }));
  const count = (s) => items.filter((x) => x.status === s).length;
  return {
    total: items.length, done: items.length, passed: count('passed'), failed: count('failed'), skipped: count('skipped'),
    interrupted: count('interrupted'), current: '', items, finished: '',
  };
}

/**
 * Hebt Verweise auf die Problem-Sammlung im fertigen HTML hervor („Bekannt: PB-007“, „Known: PB-007“, „PB-007“). Nur Text zwischen den
 * Tags wird ersetzt, nie ein Attribut. Die Eingabe ist schon maskiert (renderMarkdown), der Treffer enthält nur Buchstaben, Ziffern und „-“.
 */
export function highlightKnown(html) {
  return String(html || '').split(/(<[^>]+>)/).map((part) => (part.startsWith('<') ? part
    : part.replace(/(?:(?:Bekannt|Known):\s*)?PB-\d{3,}/g, (m) => `<mark class="known-ref">${m}</mark>`))).join('');
}
