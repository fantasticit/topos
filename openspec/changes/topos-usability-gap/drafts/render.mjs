/*
 * topos-usability-gap B 期 UX 初稿截图（v1 / v2，2026-12-05，初稿）。
 *
 * 用仓库已有的 playwright（node_modules/.pnpm/playwright@1.62.1）打开 drafts/*.html（file://），
 * 每个 <section class="screen"> 逐元素截图：亮、暗各一张；带 data-narrow 的再按 430 宽视口截亮色窄窗。
 * 暗色只作用在 :root（data-scheme='dark'），不在亮色页里画假暗色区。
 * 屏幕版本取 section 的 data-version（缺省 v1），文件名 `{屏幕}-{版本}-{light|dark|narrow}.png`；
 * 改稿后旧版本图片保留为「被替代」的历史，不覆盖。
 *
 * 用法（仓库根目录）：node openspec/changes/topos-usability-gap/drafts/render.mjs [U13 U34 …]
 * 回执按版本写到 drafts/captures-{版本}.json（只重写本次截到的版本）；页面报错或资源失败会记入回执并以非零退出。
 */
import { readdir, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../../..');
const assets = resolve(here, '../assets');
const only = new Set(process.argv.slice(2));
const { chromium } = await import(
  resolve(root, 'node_modules/.pnpm/playwright@1.62.1/node_modules/playwright/index.mjs')
);

const pages = (await readdir(here)).filter((name) => name.endsWith('.html')).sort();
const shots = [];
const issues = [];
await mkdir(assets, { recursive: true });
const browser = await chromium.launch();
try {
  for (const file of pages) {
    const url = pathToFileURL(resolve(here, file)).href;
    for (const [variant, width, scheme] of [
      ['light', 1300, 'light'],
      ['dark', 1300, 'dark'],
      ['narrow', 430, 'light'],
    ]) {
      const page = await browser.newPage({
        /* 视口要高过最长的一屏：元素超出视口时，元素截图下半截会是空白。 */
        viewport: { width, height: 4000 },
        deviceScaleFactor: 2,
        colorScheme: scheme,
      });
      page.on('pageerror', (error) =>
        issues.push({ file, kind: 'pageerror', text: error.message }),
      );
      page.on('requestfailed', (request) =>
        issues.push({ file, kind: 'requestfailed', text: request.url() }),
      );
      await page.goto(`${url}?scheme=${scheme}`);
      await page.evaluate(() => globalThis.document.fonts.ready);
      const ids = await page.$$eval('section.screen', (nodes) =>
        nodes.map((node) => ({
          id: node.id,
          narrow: node.hasAttribute('data-narrow'),
          version: node.getAttribute('data-version') ?? 'v1',
        })),
      );
      for (const { id, narrow, version } of ids) {
        if ((only.size > 0 && !only.has(id)) || (variant === 'narrow' && !narrow)) {
          continue;
        }
        const out = `${id.toLowerCase()}-${version}-${variant}.png`;
        await page.locator(`#${id}`).screenshot({ path: resolve(assets, out) });
        shots.push({ id, version, variant, file: `assets/${out}`, source: `drafts/${file}` });
      }
      await page.close();
    }
  }
} finally {
  await browser.close();
}
for (const version of new Set(shots.map((shot) => shot.version))) {
  const mine = shots.filter((shot) => shot.version === version);
  await writeFile(
    resolve(here, `captures-${version}.json`),
    `${JSON.stringify({ version, date: '2026-12-05', status: '初稿', shots: mine, issues }, null, 2)}\n`,
  );
}
process.stdout.write(`${JSON.stringify({ shots: shots.length, issues })}\n`);
if (issues.length > 0) {
  process.exitCode = 1;
}
