// Erzeugt ein Projekt-PDF aus einer Markdown-Datei.
// Aufruf (im Ordner aem-test-automation):
//   node docs/projekt/build-pdf.mjs <quelle.md> <ziel.pdf> [Titel]
// Markdown wird mit marked (fest gepinnt) nach HTML gewandelt, Chromium druckt es mit pdf.css.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const [src, out, titleArg] = process.argv.slice(2);
if (!src || !out) {
  console.error('Aufruf: node docs/projekt/build-pdf.mjs <quelle.md> <ziel.pdf> [Titel]');
  process.exit(1);
}
const title = titleArg ?? basename(src).split('_')[0].replace(/-/g, ' ');
const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'pdf.css'), 'utf8');

const tmp = mkdtempSync(join(tmpdir(), 'projekt-pdf-'));
try {
  const bodyFile = join(tmp, 'body.html');
  execFileSync('npx', ['--yes', 'marked@18.4.0', '--gfm', '-i', resolve(src), '-o', bodyFile], { stdio: 'inherit' });
  const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>${title}</title><style>${css}</style></head><body>${readFileSync(bodyFile, 'utf8')}</body></html>`;
  writeFileSync(join(tmp, 'doc.html'), html);

  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setContent(html);
  await page.pdf({
    path: resolve(out),
    format: 'Letter',
    margin: { top: '10mm', bottom: '10mm', left: '10mm', right: '10mm' },
  });
  await browser.close();
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
console.log(`PDF geschrieben: ${resolve(out)}`);
