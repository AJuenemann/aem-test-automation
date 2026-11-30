import { test, expect } from '@playwright/test';
import { spawnSync } from 'node:child_process';

/**
 * BASELINE_FROM (playwright.config.ts): DEV lässt sich gegen die Baselines von TEST vergleichen. Die Config bricht ab,
 * wenn dabei Baselines geschrieben würden. Es läuft nur das Laden der Config (`--list`), kein AEM und kein Login.
 */
const run = (env: Record<string, string>, ...args: string[]) =>
  spawnSync('npx', ['playwright', 'test', '--list', '--project=unit', ...args], {
    cwd: process.cwd(),
    env: { ...process.env, AEM_ENV: 'dev', ...env },
    encoding: 'utf-8',
    timeout: 60_000,
  });

test.describe('Baselines einer anderen Umgebung (BASELINE_FROM)', { tag: '@unit' }, () => {
  test('Nur Vergleich: gültiger Wert ohne Update-Flag lädt', () => {
    const r = run({ BASELINE_FROM: 'test' });
    expect(r.status, r.stderr).toBe(0);
  });
  test('Update-Flag in jeder Schreibweise bricht ab, --update-snapshots=none nicht', () => {
    for (const flag of ['--update-snapshots', '--update-snapshots=all', '--update-snapshots=missing', '-u']) {
      const r = run({ BASELINE_FROM: 'test' }, flag);
      expect(r.status, `${flag} hätte abbrechen müssen`).not.toBe(0);
      expect(`${r.stdout}${r.stderr}`).toContain('BASELINE_FROM=test ist nur zum Vergleichen');
    }
    expect(run({ BASELINE_FROM: 'test' }, '--update-snapshots=none').status).toBe(0);
  });
  test('Ohne BASELINE_FROM oder mit der eigenen Umgebung bleibt das Aktualisieren erlaubt', () => {
    expect(run({}, '--update-snapshots=all').status).toBe(0);
    expect(run({ BASELINE_FROM: 'dev' }, '--update-snapshots=all').status).toBe(0);
  });
  test('Ungültiger Wert bricht ab', () => {
    const r = run({ BASELINE_FROM: 'prod' });
    expect(r.status).not.toBe(0);
    expect(`${r.stdout}${r.stderr}`).toContain('Ungültiger Wert für BASELINE_FROM');
  });
});
