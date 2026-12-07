import { test, expect } from '@playwright/test';

/**
 * BASELINE_FROM (playwright.config.ts): DEV lässt sich gegen die Baselines von TEST vergleichen. Die Config bricht ab,
 * wenn dabei Baselines geschrieben würden. Die Config wird hier direkt geladen (Umgebung und Kommandozeile gesetzt, danach
 * zurückgesetzt); das ist ohne neuen Prozess schnell. Kein AEM und kein Login.
 */
let n = 0;
/** Lädt die Config frisch (eigener Cache-Schlüssel je Aufruf). Liefert null bei Erfolg, sonst die Fehlermeldung. */
async function loadConfig(env: Record<string, string>, ...args: string[]): Promise<string | null> {
  const saved = { env: { ...process.env }, argv: process.argv };
  delete process.env.BASELINE_FROM;
  Object.assign(process.env, { AEM_ENV: 'dev', ...env });
  process.argv = [...process.argv.slice(0, 2), 'test', ...args];
  try {
    await import(`../../playwright.config.ts?baseline-from=${++n}`);
    return null;
  } catch (err) {
    return (err as Error).message;
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved.env)) delete process.env[k];
    Object.assign(process.env, saved.env);
    process.argv = saved.argv;
  }
}

test.describe('Baselines einer anderen Umgebung (BASELINE_FROM)', { tag: '@unit' }, () => {
  test('Nur Vergleich: gültiger Wert ohne Update-Flag lädt', async () => {
    expect(await loadConfig({ BASELINE_FROM: 'test' })).toBeNull();
  });
  test('Update-Flag in jeder Schreibweise bricht ab, --update-snapshots=none nicht', async () => {
    for (const flag of ['--update-snapshots', '--update-snapshots=all', '--update-snapshots=missing', '-u']) {
      const err = await loadConfig({ BASELINE_FROM: 'test' }, flag);
      expect(err, `${flag} hätte abbrechen müssen`).toContain('BASELINE_FROM=test ist nur zum Vergleichen');
    }
    expect(await loadConfig({ BASELINE_FROM: 'test' }, '--update-snapshots=none')).toBeNull();
  });
  test('Ohne BASELINE_FROM oder mit der eigenen Umgebung bleibt das Aktualisieren erlaubt', async () => {
    expect(await loadConfig({}, '--update-snapshots=all')).toBeNull();
    expect(await loadConfig({ BASELINE_FROM: 'dev' }, '--update-snapshots=all')).toBeNull();
  });
  test('Ungültiger Wert bricht ab', async () => {
    expect(await loadConfig({ BASELINE_FROM: 'prod' })).toContain('Ungültiger Wert für BASELINE_FROM');
  });
});
