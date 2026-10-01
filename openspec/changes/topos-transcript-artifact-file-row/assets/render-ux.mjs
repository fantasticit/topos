import { chromium } from 'playwright';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1480, height: 980 },
  deviceScaleFactor: 1,
});
await page.goto(pathToFileURL(path.join(here, 'artifact-file-row-v1.html')).href);
await page.screenshot({ path: path.join(here, 'artifact-file-row-v1.png'), fullPage: true });
await browser.close();
