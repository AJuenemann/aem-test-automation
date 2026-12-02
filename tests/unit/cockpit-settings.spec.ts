import { test, expect } from '@playwright/test';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  SettingsError, aiReady, applyEnvUpdates, checkBaseUrl, consentValid, isComplete, isLocalRequest, mergeSettings, parseEnv, parseSettings,
  readSettings, removeSettingsFrom, resolveLocation, stripAnalysisLines, targetOf, toEnvUpdates, toPublic, validateLocationPath,
  writePointer, writeSettings, type AnalysisSettings, type LocationContext,
} from '../../cockpit/settings.js';

const empty = (): AnalysisSettings => parseSettings('');
const NOW = new Date('2026-12-02T10:00:00.000Z');
const anthropic = (extra: Parameters<typeof mergeSettings>[1] = {}) =>
  mergeSettings(empty(), { provider: 'anthropic', apiKey: 'sk-test-1234567890', model: 'm1', ...extra }, NOW);

const codeOfAsync = (p: Promise<unknown>) => p.then(() => undefined, (e: SettingsError) => e.code);
const codeOf = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (e) {
    return (e as SettingsError).code;
  }
  return undefined;
};

test.describe('Cockpit: Einstellungen der KI-Analyse', { tag: '@unit' }, () => {
  test('dotenv: Anführungszeichen und Escapes werden gelesen, Kommentare ignoriert', () => {
    const env = parseEnv('# Kommentar\nA=1\nB="x \\"y\\" \\\\z"\nexport C=\'roh\'\n\nD = frei \n');
    expect([...env.entries()]).toEqual([['A', '1'], ['B', 'x "y" \\z'], ['C', 'roh'], ['D', 'frei']]);
  });

  test('Schreiben ändert nur ANALYSIS_-Zeilen, alle anderen bleiben samt Kommentaren und Zeilenende', () => {
    const before = '# AEM\nAEM_USER=admin\nAEM_PASSWORD="p#ss"\n\nANALYSIS_MODEL="alt"\nANALYSIS_MODEL="doppelt"\nANDERES=1\n';
    const after = applyEnvUpdates(before, { ANALYSIS_MODEL: 'neu', ANALYSIS_PROVIDER: 'cli' });
    expect(after.split('\n')).toEqual([
      '# AEM', 'AEM_USER=admin', 'AEM_PASSWORD="p#ss"', '', 'ANALYSIS_MODEL="neu"', 'ANDERES=1', 'ANALYSIS_PROVIDER="cli"', '',
    ]);
    // CRLF bleibt erhalten
    expect(applyEnvUpdates('A=1\r\n', { ANALYSIS_X: 'y' })).toBe('A=1\r\n\r\n# --- KI-Fehleranalyse (vom Cockpit verwaltet) ---\r\nANALYSIS_X="y"\r\n');
  });

  test('Erster Eintrag bekommt eine Kopfzeile, undefined entfernt den Schlüssel', () => {
    const first = applyEnvUpdates('AEM_USER=a\n', { ANALYSIS_PROVIDER: 'openai' });
    expect(first).toBe('AEM_USER=a\n\n# --- KI-Fehleranalyse (vom Cockpit verwaltet) ---\nANALYSIS_PROVIDER="openai"\n');
    expect(applyEnvUpdates(first, { ANALYSIS_PROVIDER: undefined })).toContain('AEM_USER=a');
    expect(parseEnv(applyEnvUpdates(first, { ANALYSIS_PROVIDER: undefined })).has('ANALYSIS_PROVIDER')).toBe(false);
    expect(applyEnvUpdates('', {})).toBe('');
  });

  test('Sonderzeichen und Pfade mit Backslash überstehen Schreiben und Lesen', () => {
    const s = mergeSettings(empty(), { provider: 'cli', cliCommand: 'C:\\Tools\\kiro "cli".exe', cliArgs: ['a b', '--x="y"', '{prompt}'] }, NOW);
    const back = parseSettings(applyEnvUpdates('', toEnvUpdates(s)));
    expect(back.cliCommand).toBe('C:\\Tools\\kiro "cli".exe');
    expect(back.cliArgs).toEqual(['a b', '--x="y"', '{prompt}']);
  });

  test('stripAnalysisLines entfernt alles Eigene samt Kopfzeile und lässt den Rest', () => {
    const text = applyEnvUpdates('AEM_USER=a\n', toEnvUpdates(anthropic()));
    expect(stripAnalysisLines(text)).toBe('AEM_USER=a\n');
    expect(stripAnalysisLines(applyEnvUpdates('', toEnvUpdates(anthropic())))).toBe('');
  });

  test('Einwilligung gilt nur für das Ziel, für das sie erteilt wurde', () => {
    const s = anthropic({ consent: true });
    expect(s.consentAt).toBe(NOW.toISOString());
    expect(consentValid(s)).toBe(true);
    expect(aiReady(s)).toBe(true);
    // Anderer Anbieter, andere Adresse, anderer Befehl: Einwilligung erlischt.
    expect(consentValid(mergeSettings(s, { provider: 'openai', baseUrl: 'https://api.openai.com/v1' }))).toBe(false);
    expect(consentValid(mergeSettings(s, { baseUrl: 'https://gateway.example.com' }))).toBe(false);
    expect(consentValid(mergeSettings(s, { apiKey: 'neuer-schluessel-123' }))).toBe(true); // Schlüssel ändert das Ziel nicht
    const cli = mergeSettings(empty(), { provider: 'cli', cliCommand: 'kiro-cli', consent: true }, NOW);
    expect(consentValid(cli)).toBe(true);
    expect(consentValid(mergeSettings(cli, { cliCommand: 'anderes-tool' }))).toBe(false);
    // Widerruf
    expect(consentValid(mergeSettings(s, { consent: false }))).toBe(false);
    // Ohne Einwilligung ist die KI nie bereit, auch wenn alles eingetragen ist.
    expect(aiReady(anthropic())).toBe(false);
    expect(isComplete(anthropic())).toBe(true);
  });

  test('Einwilligung braucht einen Anbieter', () => {
    expect(codeOf(() => mergeSettings(empty(), { consent: true }))).toBe('settings.consentNeedsProvider');
  });

  test('Ziel: Standardadresse von Anthropic, Groß-/Kleinschreibung und Schrägstrich am Ende zählen nicht', () => {
    expect(targetOf({ provider: 'anthropic', baseUrl: '', cliCommand: '' })).toBe('anthropic|https://api.anthropic.com');
    expect(targetOf({ provider: 'openai', baseUrl: 'https://A.example/v1/', cliCommand: '' })).toBe('openai|https://a.example/v1');
  });

  test('Vollständigkeit: Schlüssel nur bei entfernten Diensten Pflicht, CLI braucht einen Befehl', () => {
    expect(isComplete(mergeSettings(empty(), { provider: 'openai', baseUrl: 'http://localhost:11434/v1', model: 'm' }))).toBe(true);
    expect(isComplete(mergeSettings(empty(), { provider: 'openai', baseUrl: 'https://gateway.example.com/v1', model: 'm' }))).toBe(false);
    expect(isComplete(mergeSettings(empty(), { provider: 'anthropic', model: 'm' }))).toBe(false);
    expect(isComplete(mergeSettings(empty(), { provider: 'cli' }))).toBe(false);
    expect(isComplete(mergeSettings(empty(), { provider: 'cli', cliCommand: 'x' }))).toBe(true);
    expect(isComplete(empty())).toBe(false);
  });

  test('Prüfung: https Pflicht (http nur lokal), keine Zugangsdaten in der Adresse, keine Zeilenumbrüche', () => {
    expect(checkBaseUrl('https://api.example.com/v1/')).toBe('https://api.example.com/v1');
    expect(checkBaseUrl('http://localhost:11434/v1')).toBe('http://localhost:11434/v1');
    expect(checkBaseUrl('http://127.0.0.1:1234/v1')).toBe('http://127.0.0.1:1234/v1');
    expect(codeOf(() => checkBaseUrl('http://gateway.example.com'))).toBe('settings.httpsRequired');
    expect(codeOf(() => checkBaseUrl('ftp://x'))).toBe('settings.httpsRequired');
    expect(codeOf(() => checkBaseUrl('kein url'))).toBe('settings.invalidUrl');
    expect(codeOf(() => checkBaseUrl('https://user:pw@api.example.com'))).toBe('settings.urlCredentials');
    expect(codeOf(() => mergeSettings(empty(), { model: 'm\nANALYSIS_API_KEY=boese' }))).toBe('settings.noLineBreaks');
    expect(codeOf(() => mergeSettings(empty(), { cliArgs: ['ok', 'a\r\nb'] }))).toBe('settings.noLineBreaks');
    expect(codeOf(() => mergeSettings(empty(), { provider: 'quatsch' as never }))).toBe('settings.invalidProvider');
    expect(codeOf(() => mergeSettings(empty(), { timeoutSec: 1 }))).toBe('settings.invalidTimeout');
    expect(codeOf(() => mergeSettings(empty(), { timeoutSec: 99999 }))).toBe('settings.invalidTimeout');
  });

  test('Schlüssel: leer lässt ihn stehen, clearApiKey löscht ihn, die Ansicht zeigt nur eine Maske', () => {
    const s = anthropic();
    expect(mergeSettings(s, { apiKey: '' }).apiKey).toBe('sk-test-1234567890');
    expect(mergeSettings(s, { clearApiKey: true }).apiKey).toBe('');
    const pub = toPublic(s);
    expect(pub).not.toHaveProperty('apiKey');
    expect(JSON.stringify(pub)).not.toContain('sk-test-1234567890');
    expect(pub.apiKeyHint).toBe('••••7890');
    expect(pub.hasApiKey).toBe(true);
    expect(toPublic(empty()).apiKeyHint).toBe('');
  });

  test('Schlüssel gehört zum Ziel: Bei Wechsel von Dienst oder Adresse ohne neuen Schlüssel wird der alte gelöscht', () => {
    const s = anthropic();
    expect(mergeSettings(s, { model: 'anderes' }).apiKey).toBe('sk-test-1234567890'); // gleiches Ziel: bleibt
    expect(mergeSettings(s, { baseUrl: 'https://api.anthropic.com/' }).apiKey).toBe('sk-test-1234567890'); // nur Schreibweise
    expect(mergeSettings(s, { provider: 'openai', baseUrl: 'http://localhost:11434/v1' }).apiKey).toBe('');
    expect(mergeSettings(s, { baseUrl: 'https://gateway.example.com' }).apiKey).toBe('');
    expect(mergeSettings(s, { baseUrl: 'https://gateway.example.com', apiKey: 'neuer-schluessel-123' }).apiKey).toBe('neuer-schluessel-123');
    expect(mergeSettings(s, { provider: 'cli', cliCommand: 'kiro-cli' }).apiKey).toBe('');
  });

  test('Bilder: ohne Anbieter nie; ein Wechsel des Anbietertyps nimmt die Wahl nicht mit; ein CLI kann sie ausdrücklich setzen', () => {
    expect(anthropic({ sendImages: true }).sendImages).toBe(true);
    const wechsel = mergeSettings(anthropic({ sendImages: true }), { provider: 'cli', cliCommand: 'x' });
    expect(wechsel.sendImages).toBe(false);
    // Ob das Programm Bilder bekommt, entscheidet erst der Server anhand der Voreinstellung (`imageFiles`).
    expect(mergeSettings(empty(), { provider: 'cli', cliCommand: 'x', sendImages: true }).sendImages).toBe(true);
    expect(mergeSettings(empty(), { sendImages: true }).sendImages).toBe(false);
  });

  test('Standardwerte entfallen in der Datei (Zeitlimit, Auth-Art)', () => {
    const u = toEnvUpdates(anthropic());
    expect(u.ANALYSIS_TIMEOUT_SEC).toBeUndefined();
    expect(u.ANALYSIS_AUTH_STYLE).toBeUndefined();
    expect(toEnvUpdates(anthropic({ timeoutSec: 30 })).ANALYSIS_TIMEOUT_SEC).toBe('30');
    expect(toEnvUpdates(mergeSettings(empty(), { authStyle: 'api-key' })).ANALYSIS_AUTH_STYLE).toBe('api-key');
  });

  test('Lokale Anfragen: Host und Origin müssen zum eigenen Rechner gehören und zusammenpassen', () => {
    expect(isLocalRequest({ host: 'localhost:4321' })).toBe(true);
    expect(isLocalRequest({ host: 'cockpit.localhost:4321', origin: 'http://cockpit.localhost:4321' })).toBe(true);
    expect(isLocalRequest({ host: '127.0.0.1:4321', origin: 'http://127.0.0.1:4321' })).toBe(true);
    expect(isLocalRequest({ host: '[::1]:4321', origin: 'http://[::1]:4321' })).toBe(true);
    expect(isLocalRequest({ host: 'boese.example.com:4321' })).toBe(false); // DNS-Rebinding
    expect(isLocalRequest({ host: 'localhost:4321', origin: 'https://boese.example.com' })).toBe(false);
    expect(isLocalRequest({ host: 'localhost:4321', origin: 'http://localhost:9999' })).toBe(false);
    expect(isLocalRequest({ host: 'localhost.boese.com' })).toBe(false);
    expect(isLocalRequest({ origin: 'http://localhost:4321' })).toBe(false);
    expect(isLocalRequest({ host: 'localhost:4321', origin: 'kein url' })).toBe(false);
  });
});

test.describe('Cockpit: Speicherort der KI-Einstellungen', { tag: '@unit' }, () => {
  let dir = '';
  let ctx: LocationContext;
  test.beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'cockpit-settings-'));
    mkdirSync(path.join(dir, 'root'));
    mkdirSync(path.join(dir, 'served'));
    mkdirSync(path.join(dir, 'other'));
    ctx = { suiteRoot: path.join(dir, 'root'), servedDirs: [path.join(dir, 'served')] };
  });
  test.afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test('Standard ist .env im Projekt, die Zeigerdatei verlegt den Ort, die Umgebungsvariable legt ihn fest', async () => {
    expect(await resolveLocation(ctx)).toEqual({ path: path.join(dir, 'root', '.env'), source: 'default', fixed: false });
    const elsewhere = path.join(dir, 'other', 'ki.env');
    await writePointer(ctx, elsewhere);
    expect(await resolveLocation(ctx)).toEqual({ path: elsewhere, source: 'pointer', fixed: false });
    await writePointer(ctx, null);
    expect((await resolveLocation(ctx)).source).toBe('default');
    const fixed = await resolveLocation({ ...ctx, envPath: path.join(dir, 'x.env') });
    expect(fixed).toEqual({ path: path.join(dir, 'x.env'), source: 'env', fixed: true });
    // Eine beschädigte Zeigerdatei fällt auf den Standard zurück.
    writeFileSync(path.join(dir, 'root', '.cockpit-settings-location'), '{kaputt');
    expect((await resolveLocation(ctx)).source).toBe('default');
  });

  test('Pfadprüfung: absolut, Ordner vorhanden, keine Datei in ausgelieferten Ordnern, kein Ordner als Ziel', async () => {
    expect(await validateLocationPath(path.join(dir, 'other', 'neu.env'), ctx)).toBe(path.join(dir, 'other', 'neu.env'));
    expect(await codeOfAsync(validateLocationPath('relativ/x.env', ctx))).toBe('settings.pathNotAbsolute');
    expect(await codeOfAsync(validateLocationPath(path.join(dir, 'fehlt', 'x.env'), ctx))).toBe('settings.dirMissing');
    expect(await codeOfAsync(validateLocationPath(path.join(dir, 'served', 'x.env'), ctx))).toBe('settings.pathServed');
    expect(await codeOfAsync(validateLocationPath(path.join(dir, 'served', '..', 'served', 'x.env'), ctx))).toBe('settings.pathServed');
    expect(await codeOfAsync(validateLocationPath(path.join(dir, 'other'), ctx))).toBe('settings.pathIsDir');
  });

  test('Schreiben: Rechte 600, andere Zeilen bleiben, Lesen liefert dieselben Werte, keine Temp-Datei bleibt', async () => {
    const file = path.join(dir, 'root', '.env');
    writeFileSync(file, 'AEM_USER=admin\nAEM_PASSWORD=geheim\n', { mode: 0o644 });
    const s = anthropic({ consent: true, timeoutSec: 45 });
    await writeSettings(file, s);
    expect((statSync(file).mode & 0o777).toString(8)).toBe('600');
    const text = readFileSync(file, 'utf-8');
    expect(text.startsWith('AEM_USER=admin\nAEM_PASSWORD=geheim\n')).toBe(true);
    expect(await readSettings(file)).toEqual(s);
    expect(readFileSync(file, 'utf-8')).toContain('ANALYSIS_API_KEY="sk-test-1234567890"');
    expect(readdirSync(path.join(dir, 'root')).filter((n: string) => n.endsWith('.tmp'))).toEqual([]);
  });

  test('Umzug: neuer Ort bekommt die Werte, der alte verliert nur die ANALYSIS_-Zeilen', async () => {
    const oldFile = path.join(dir, 'root', '.env');
    const newFile = path.join(dir, 'other', 'ki.env');
    writeFileSync(oldFile, 'AEM_USER=admin\n');
    const s = anthropic();
    await writeSettings(oldFile, s);
    await writeSettings(newFile, s);
    await removeSettingsFrom(oldFile);
    expect(readFileSync(oldFile, 'utf-8')).toBe('AEM_USER=admin\n');
    expect(await readSettings(newFile)).toEqual(s);
    await removeSettingsFrom(path.join(dir, 'fehlt.env')); // fehlende Datei ist kein Fehler
  });

  test('Fehlende Datei liefert leere Einstellungen', async () => {
    expect(await readSettings(path.join(dir, 'gibt-es-nicht.env'))).toEqual(empty());
  });

  test('Schreibfehler werden als Einstellungsfehler gemeldet und hinterlassen keine Temp-Datei', async () => {
    const code = await codeOfAsync(writeSettings(path.join(dir, 'fehlt', 'x.env'), anthropic()));
    expect(code).toBe('settings.writeFailed');
  });
});
