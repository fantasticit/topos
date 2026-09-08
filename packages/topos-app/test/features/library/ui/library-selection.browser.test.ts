import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
let server: ViteDevServer;
let browser: Browser;
let url: string;
beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    plugins: [react()],
    resolve: { alias: { '@': path.join(root, 'src') } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  url = server.resolvedUrls!.local[0]!;
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
  await server?.close();
});
it('鼠标与键盘切换勾选时复选框不启动形变动画，焦点保留在原文件', async () => {
  const page = await browser.newPage();
  try {
    await page.goto(`${url}test/library-selection.html`);
    const checkbox = page.getByRole('checkbox', { name: '选择文件：产物工具改进建议.md' });
    await checkbox.click();
    const transitions = await checkbox.evaluate((input) =>
      input
        .parentElement!.getAnimations({ subtree: true })
        .map((animation) => (animation as CSSTransition).transitionProperty),
    );
    expect(transitions.filter((property) => property === 'transform')).toEqual([]);
    await checkbox.press('Space');
    expect(await checkbox.isChecked()).toBe(false);
    expect(await checkbox.evaluate((input) => input === document.activeElement)).toBe(true);
  } finally {
    await page.close();
  }
});
