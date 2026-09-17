import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let server: ViteDevServer;
let browser: Browser;
let baseUrl: string;
beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    plugins: [react()],
    resolve: { alias: { '@': path.join(root, 'src') } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  baseUrl = server.resolvedUrls?.local[0] ?? '';
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
  await server?.close();
});
it('窄窗口中展开原文、单选后提交，历史不重复作答', async () => {
  const page = await browser.newPage({ viewport: { width: 430, height: 900 } });
  try {
    await page.goto(`${baseUrl}test/request-ui-preview.html?view=question`);
    await page.locator('[data-request]').waitFor();
    expect(await page.locator('a[href^="mailto:"]').count()).toBe(0);
    await page.locator('[data-composer-answer] [data-prompt-expand]').click();
    expect(
      await page
        .locator('[data-composer-answer] [data-prompt-expanded]')
        .getAttribute('data-prompt-expanded'),
    ).toBe('true');
    await page.getByRole('radio').first().check();
    expect(await page.locator('[data-composer-answer]').count()).toBe(1);
    await page.locator('[data-answer-submit]').click();
    await page.locator('[data-composer-answer]').waitFor({ state: 'detached' });
    expect(await page.locator('[data-request]').getAttribute('data-request-status')).toBe(
      'answered',
    );
    await page.locator('[data-request] [data-request-disclosure]').click();
    expect(await page.locator('[data-request-answer]').isVisible()).toBe(true);
  } finally {
    await page.close();
  }
});
it('审批空白 Enter 不授权，按钮明确提交后收起', async () => {
  const page = await browser.newPage();
  try {
    await page.goto(`${baseUrl}test/request-ui-preview.html?view=approval`);
    await page.locator('[data-answer-confirm]').waitFor();
    await page.keyboard.press('Enter');
    expect(await page.locator('[data-composer-answer]').count()).toBe(1);
    await page.locator('[data-answer-confirm]').click();
    await page.locator('[data-composer-answer]').waitFor({ state: 'detached' });
    expect(await page.locator('[data-request]').getAttribute('data-approval-stage')).toBe(
      'submitted',
    );
  } finally {
    await page.close();
  }
});

it('提问和审批位于输入区，通道回答后恢复输入并收起历史', async () => {
  const page = await browser.newPage({ viewport: { width: 430, height: 850 } });
  try {
    for (const view of ['question', 'approval', 'multiple']) {
      await page.goto(`${baseUrl}test/request-ui-preview.html?view=${view}&theme=dark&long=1`);
      await page.locator('[data-composer-answer]').waitFor();
      expect(await page.locator('[data-composer="true"] [data-composer-answer]').count()).toBe(1);
      expect(await page.locator('[data-request] [data-composer-answer]').count()).toBe(0);
      const bounds = await page.locator('[data-composer-answer]').boundingBox();
      expect(bounds!.x).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(430);
      await page.locator('[data-request] [data-request-disclosure]').first().click();
      await page.locator('[data-remote-answer]').click();
      await page.locator('[data-composer-answer]').waitFor({ state: 'detached' });
      /*
       * 收起是**正文量不出高度**，不只是那个开合标记翻了面。标记与 `aria-expanded`
       * 同出一处 state，断它等于把 state 抄一遍；断正文能连带守住折叠那套 CSS
       * （`grid-template-rows: 0fr` + `overflow: hidden`）真的把内容裁掉了。
       * 收起带 200ms 过渡，所以用 `waitFor` 等它落地，不是当场量。
       */
      await page.locator('[data-request] [data-request-body]').first().waitFor({ state: 'hidden' });
      expect(
        await page
          .locator('[data-request] [data-request-open]')
          .first()
          .getAttribute('data-request-open'),
      ).toBe('false');
    }
  } finally {
    await page.close();
  }
});
