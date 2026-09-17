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
it('审批边界留在内容列内，折叠标题上下留白相等', async () => {
  const p = await browser.newPage({ viewport: { width: 430, height: 650 } });
  try {
    await p.goto(`${baseUrl}test/desktop-ux-preview.html?view=request`);
    const card = await p.locator('[data-request]').boundingBox();
    const parent = await p.locator('[data-request-boundary]').boundingBox();
    expect(card!.x).toBeGreaterThanOrEqual(parent!.x);
    expect(card!.x + card!.width).toBeLessThanOrEqual(parent!.x + parent!.width);
    const head = await p.locator('[data-request-head]').boundingBox();
    expect(
      Math.abs(head!.y - card!.y - (card!.y + card!.height - head!.y - head!.height)),
    ).toBeLessThanOrEqual(1);
  } finally {
    await p.close();
  }
});
it('窄窗口授权与成功弹窗的标题和操作留在视口内', async () => {
  const p = await browser.newPage({ viewport: { width: 430, height: 600 } });
  try {
    for (const view of ['auth', 'ready']) {
      await p.goto(`${baseUrl}test/desktop-ux-preview.html?view=${view}`);
      await p.locator('.ant-modal-footer').waitFor();
      const box = await p.locator('.ant-modal-container').boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(430);
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.y + box!.height).toBeLessThanOrEqual(600);
    }
  } finally {
    await p.close();
  }
});

it('删除确认在触发按钮旁，取消不删除，确认才删除', async () => {
  const p = await browser.newPage({ viewport: { width: 900, height: 750 } });
  try {
    await p.goto(`${baseUrl}test/desktop-ux-preview.html?view=manage`);
    const trigger = p.getByRole('button', { name: '删除连接', exact: true });
    await trigger.click();
    const popup = p.locator('.ant-popover-content');
    await popup.waitFor({ state: 'visible' });
    const anchor = await trigger.boundingBox();
    const box = await popup.boundingBox();
    expect(Math.abs(box!.y - anchor!.y)).toBeLessThan(180);
    await p.getByRole('button', { name: /取\s*消/, exact: true }).click();
    expect(await p.locator('body').getAttribute('data-removed')).toBeNull();
    await trigger.click();
    await p.getByRole('button', { name: '确认删除', exact: true }).click();
    expect(await p.locator('body').getAttribute('data-removed')).toBe('true');
  } finally {
    await p.close();
  }
});

it('长命令待审批、提交及展开历史均不超出转录列', async () => {
  const p = await browser.newPage({ viewport: { width: 430, height: 850 } });
  try {
    await p.goto(`${baseUrl}test/request-ui-preview.html?view=approval&long=1`);
    const checkBounds = async () => {
      const card = await p.locator('[data-request]').boundingBox();
      const parent = await p.locator('[data-assistant-body]').boundingBox();
      expect(card!.x).toBeGreaterThanOrEqual(parent!.x);
      expect(card!.x + card!.width).toBeLessThanOrEqual(parent!.x + parent!.width);
    };
    await p.locator('[data-answer-confirm]').waitFor();
    await checkBounds();
    await p.locator('[data-answer-confirm]').click();
    await p.locator('[data-composer-answer]').waitFor({ state: 'detached' });
    await checkBounds();
    await p.locator('[data-request] [data-request-disclosure]').click();
    /*
     * 先确认它**真的展开了**再量边界——不然展开失灵时这一次量的是收起态那张卡片，
     * 而用例名写的是「展开历史均不超出转录列」。
     */
    await p.locator('[data-request] [data-request-body]').waitFor({ state: 'visible' });
    await checkBounds();
  } finally {
    await p.close();
  }
});
