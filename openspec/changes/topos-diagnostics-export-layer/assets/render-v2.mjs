import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const requireFromPackage = createRequire(
  new URL('../../../../packages/topos-plugin-automation/package.json', import.meta.url),
);
const { chromium } = requireFromPackage('playwright');
const browser = await chromium.launch();
try {
  for (const [name, query] of [
    ['draft-v2-light.png', 'scheme=light'],
    ['draft-v2-dark.png', 'scheme=dark'],
    ['draft-v2-reduced-motion.png', 'scheme=light&motion=reduced'],
  ]) {
    const page = await browser.newPage({ viewport: { width: 1200, height: 760 } });
    await page.goto(`${pathToFileURL(path.join(here, 'draft-v2.html')).href}?${query}`);
    await page.screenshot({ path: path.join(here, name), fullPage: true });
    await page.close();
  }
} finally {
  await browser.close();
}
