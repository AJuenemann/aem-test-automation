import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import config from '../../playwright.config.js';

/**
 * Baselines entstehen nie still (04.12.2026): Ohne ausdrückliches Flag schreibt kein Lauf eine fehlende Baseline.
 * Sonst würde nach dem Upgrade der Nach-Stand zum „Vorher-Stand“. Schreiben nur über die Skripte und das Cockpit.
 */
test.describe('Baselines nur ausdrücklich schreiben', { tag: '@unit' }, () => {
  test('Standard der Config ist „none“, und dieser Lauf (ohne Flag) übernimmt ihn', () => {
    expect(config.updateSnapshots).toBe('none');
    expect(test.info().config.updateSnapshots).toBe('none');
  });

  test('Die Skripte zum Erzeugen setzen den Schreibmodus ausdrücklich', () => {
    const scripts = (JSON.parse(readFileSync('package.json', 'utf-8')) as { scripts: Record<string, string> }).scripts;
    expect(scripts['baseline:visual']).toContain('--update-snapshots=all');
    expect(scripts['update-snapshots']).toContain('--update-snapshots=all');
    expect(scripts['baseline:firefox']).toContain('--update-snapshots=missing');
  });
});
