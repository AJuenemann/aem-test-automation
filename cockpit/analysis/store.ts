/**
 * Dauerhafte Ablage der KI-Auswertungen am Testlauf: `cockpit/runs/<id>/analysis-ai.json`.
 * Löscht man den Lauf, verschwinden die Auswertungen mit. Zusätzlich steht eine Kurzfassung in der
 * `meta.json` des Laufs (`analysis`), damit die Historie zeigt, dass ein Lauf ausgewertet wurde.
 */
import { promises as fs, existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

export interface SavedAi {
  id: string;
  /** ISO-Zeitstempel der Auswertung. */
  createdAt: string;
  lang: 'de' | 'en';
  /** Anbietertyp (anthropic, openai, cli). */
  provider: string;
  /** Id der Voreinstellung (für den Anzeigenamen in der Sprache der Oberfläche). */
  preset: string;
  /** Anzeigename zum Zeitpunkt der Auswertung (Rückfall, wenn die Voreinstellung fehlt). */
  service: string;
  model: string;
  /** Anzahl der mitgesendeten Bildausschnitte. */
  images: number;
  /** Stand der regelbasierten Auswertung zu diesem Zeitpunkt. */
  failed: number;
  groups: Record<string, number>;
  /** Antwort der KI (Markdown). */
  text: string;
  /** Intensiv-Analyse des Testlotsen (ältere Einträge haben das Feld nicht). */
  mode?: 'intensive';
}

export const SAVED_FILE = 'analysis-ai.json';
/** Mehr braucht niemand; verhindert unbegrenztes Wachstum bei wiederholten Aufrufen. */
const MAX_ENTRIES = 50;

async function writeAtomic(file: string, text: string): Promise<void> {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    await fs.writeFile(tmp, text);
    await fs.rename(tmp, file);
  } catch (err) {
    await fs.rm(tmp, { force: true });
    throw err;
  }
}

/** Gespeicherte Auswertungen, neueste zuerst. Fehlende oder defekte Datei ergibt eine leere Liste. */
export async function readSaved(runDir: string): Promise<SavedAi[]> {
  const file = path.join(runDir, SAVED_FILE);
  if (!existsSync(file)) return [];
  try {
    const raw = JSON.parse(await fs.readFile(file, 'utf-8')) as { entries?: SavedAi[] };
    return Array.isArray(raw.entries) ? raw.entries.filter((e) => typeof e?.text === 'string') : [];
  } catch {
    return [];
  }
}

/** Hängt eine Auswertung vorn an, schreibt atomar und aktualisiert die Kurzfassung in der meta.json. */
export async function appendSaved(runDir: string, entry: Omit<SavedAi, 'id'>): Promise<{ entry: SavedAi; entries: SavedAi[] }> {
  const full: SavedAi = { id: randomUUID(), ...entry };
  const entries = [full, ...(await readSaved(runDir))].slice(0, MAX_ENTRIES);
  await writeAtomic(path.join(runDir, SAVED_FILE), JSON.stringify({ entries }, null, 2) + '\n');
  await updateMeta(runDir, entries);
  return { entry: full, entries };
}

/** Zahl der Intensiv-Analysen (eigene Kennzeichnung in der Historie: sie kosten deutlich mehr). */
export const countIntensive = (entries: SavedAi[]) => entries.filter((e) => e.mode === 'intensive').length;

async function updateMeta(runDir: string, entries: SavedAi[]): Promise<void> {
  const file = path.join(runDir, 'meta.json');
  if (!existsSync(file)) return;
  try {
    const meta = JSON.parse(await fs.readFile(file, 'utf-8')) as Record<string, unknown>;
    const last = entries[0];
    meta.analysis = last ? { ai: entries.length, intensive: countIntensive(entries), lastAt: last.createdAt, service: last.service, model: last.model } : undefined;
    await writeAtomic(file, JSON.stringify(meta, null, 2));
  } catch { /* defekte meta.json: die Auswertung selbst ist trotzdem gespeichert */ }
}
