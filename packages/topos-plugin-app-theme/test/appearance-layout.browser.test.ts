import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

it('窄窗口没有横向溢出，切换主题后保留键盘焦点', async () => {
  const server = await createServer({
    root,
    configFile: false,
    plugins: [react()],
    resolve: { alias: { '@': path.join(root, 'src') } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 430, height: 800 },
      reducedMotion: 'no-preference',
    });
    await page.goto(`${server.resolvedUrls?.local[0] ?? ''}test/appearance-layout.html`);
    const dark = page.locator('[data-scheme-option="dark"]');
    await dark.waitFor();
    const siblingHeights = await page.evaluate(() => {
      const root = document.createElement('div');
      root.dataset.pluginSurfaceRoot = 'adjacent';
      const section = document.createElement('section');
      const reference = document.createElement('div');
      section.textContent = reference.textContent = '相邻界面';
      root.append(section, reference);
      document.body.append(root);
      const heights = [section, reference].map((node) => node.getBoundingClientRect().height);
      root.remove();
      return heights;
    });
    expect(siblingHeights[0]).toBe(siblingHeights[1]);
    /*
     * 没有侧栏原生材质的窗口里不摆一个恒为禁用的开关（topos-windows-solid-sidebar WS-01b）：
     * 这一行只在能力位为真时出现。
     */
    await expect.poll(() => page.getByRole('switch', { name: '降低侧栏透明度' }).count()).toBe(0);
    await dark.focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => dark.getAttribute('aria-pressed')).toBe('true');
    await expect
      .poll(() => page.locator('html').getAttribute('data-theme-committed'))
      .toContain('dark');
    expect(await dark.evaluate((element) => document.activeElement === element)).toBe(true);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(
      false,
    );
    expect(
      await page
        .locator('.scheme-preview')
        .first()
        .evaluate((element) => Number.parseFloat(getComputedStyle(element).transitionDuration)),
    ).toBeGreaterThan(0.1);
    await page.getByText('始终减少', { exact: true }).click();
    await expect.poll(() => page.locator('html').getAttribute('data-motion')).toBe('reduce');
    expect(
      await page
        .locator('.scheme-preview')
        .first()
        .evaluate((element) => {
          return Number.parseFloat(getComputedStyle(element).transitionDuration);
        }),
    ).toBeLessThan(0.001);
    if (process.env.TOPOS_CAPTURE_APPEARANCE_DIR !== undefined) {
      const assets = path.resolve(process.env.TOPOS_CAPTURE_APPEARANCE_DIR);
      await page.screenshot({
        path: path.join(assets, 'appearance-implementation-430-dark.png'),
        animations: 'disabled',
      });
      await page.setViewportSize({ width: 900, height: 800 });
      await page.screenshot({
        path: path.join(assets, 'appearance-implementation-900-dark.png'),
        animations: 'disabled',
      });
      await page.locator('[data-scheme-option="light"]').click();
      await expect.poll(() => page.locator('html').getAttribute('data-scheme')).toBe('light');
      await expect
        .poll(() => page.locator('html').getAttribute('data-theme-committed'))
        .toContain('light');
      await page.screenshot({
        path: path.join(assets, 'appearance-implementation-900-light.png'),
        animations: 'disabled',
      });
    }
  } finally {
    await browser.close();
    await server.close();
  }
}, 60_000);

/*
 * 另一态（topos-windows-solid-sidebar WS-01b，评审修订补）：有侧栏原生材质时这一行出现、只出现一次，
 * 而且真的能用——点一下，开关翻到开，补丁 `{ reduceTransparency: true }` 经宿主写回。
 */
it('有侧栏原生材质时「降低侧栏透明度」出现且可用，切换后经宿主写回', async () => {
  const server = await createServer({
    root,
    configFile: false,
    plugins: [react()],
    resolve: { alias: { '@': path.join(root, 'src') } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(
      `${server.resolvedUrls?.local[0] ?? ''}test/appearance-layout.html?native-material`,
    );
    const toggle = page.getByRole('switch', { name: '降低侧栏透明度' });
    await expect.poll(() => toggle.count()).toBe(1);
    expect(await toggle.isEnabled()).toBe(true);
    expect(await toggle.getAttribute('aria-checked')).toBe('false');
    await toggle.click();
    await expect.poll(() => toggle.getAttribute('aria-checked')).toBe('true');
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { __appliedAppearancePatches: unknown[] })
            .__appliedAppearancePatches,
      ),
    ).toEqual([{ reduceTransparency: true }]);
  } finally {
    await browser.close();
    await server.close();
  }
}, 60_000);
