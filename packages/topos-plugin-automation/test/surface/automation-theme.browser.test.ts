import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from 'playwright';
import { createServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let server: Awaited<ReturnType<typeof createServer>>;
let browser: Awaited<ReturnType<typeof chromium.launch>>;
let baseUrl: string;

beforeAll(async () => {
  server = await createServer({
    root: packageRoot,
    configFile: path.resolve(packageRoot, 'vitest.browser.config.ts'),
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  baseUrl = server.resolvedUrls?.local[0] ?? '';
  browser = await chromium.launch({ channel: 'chrome' });
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

function channel(value: string): readonly number[] {
  return [...value.matchAll(/[\d.]+/gu)].slice(0, 3).map(([part]) => Number(part));
}

function luminance(value: string): number {
  const [red = 0, green = 0, blue = 0] = channel(value).map((part) => {
    const fraction = part / 255;
    return fraction <= 0.04045 ? fraction / 12.92 : ((fraction + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(foreground: string, background: string): number {
  const values = [luminance(foreground), luminance(background)].sort((left, right) => right - left);
  return ((values[0] ?? 0) + 0.05) / ((values[1] ?? 0) + 0.05);
}

for (const [scheme, width] of [
  ['light', 760],
  ['dark', 760],
  ['dark', 380],
] as const) {
  it(`${scheme} ${width}px 下未选中页签清晰可读且可切换`, async () => {
    const page = await browser.newPage({ viewport: { width, height: 480 } });
    await page.goto(`${baseUrl}test/automation-theme.html?scheme=${scheme}`);
    await page.locator('#root[data-ready="true"]').waitFor();
    const tabs = page.locator('.ant-tabs-tab');
    const inactive = tabs.filter({ hasText: '任务模板' });
    const colors = await inactive.evaluate((tab) => ({
      foreground: getComputedStyle(tab).color,
      background: getComputedStyle(document.body).backgroundColor,
    }));
    expect(contrast(colors.foreground, colors.background)).toBeGreaterThanOrEqual(4.5);
    await inactive.click();
    expect(await inactive.getAttribute('class')).toContain('ant-tabs-tab-active');
    const shots = process.env['TOPOS_AUTOMATION_TAB_SHOTS'];
    if (shots !== undefined) {
      await page.screenshot({ path: path.join(shots, `automation-tabs-${scheme}-${width}.png`) });
    }
    for (const label of ['运行记录', '我的任务']) {
      const next = tabs.filter({ hasText: label });
      await next.click();
      expect(await next.getAttribute('class')).toContain('ant-tabs-tab-active');
    }
    const activeButton = tabs.filter({ hasText: '我的任务' }).locator('.ant-tabs-tab-btn');
    await activeButton.focus();
    expect(await activeButton.evaluate((button) => document.activeElement === button)).toBe(true);
    await page.close();
  });
}

for (const [start, next] of [
  ['light', 'dark'],
  ['dark', 'light'],
] as const) {
  it(`嵌入页面运行中从 ${start} 切到 ${next} 时页签跟随宿主`, async () => {
    const page = await browser.newPage({ viewport: { width: 760, height: 480 } });
    await page.goto(`${baseUrl}test/automation-theme.html?scheme=${start}`);
    await page.locator('#root[data-ready="true"]').waitFor();
    const tab = page.locator('.ant-tabs-tab').filter({ hasText: '任务模板' });
    await tab.click();
    const activeButton = tab.locator('.ant-tabs-tab-btn');
    await activeButton.focus();
    await page.evaluate((scheme) => {
      document.documentElement.dataset['scheme'] = scheme;
    }, next);
    const other = page.locator('.ant-tabs-tab').filter({ hasText: '运行记录' });
    await expect
      .poll(async () => {
        const colors = await other.evaluate((element) => ({
          foreground: getComputedStyle(element).color,
          background: getComputedStyle(document.body).backgroundColor,
        }));
        return contrast(colors.foreground, colors.background);
      })
      .toBeGreaterThanOrEqual(4.5);
    expect(await tab.getAttribute('class')).toContain('ant-tabs-tab-active');
    expect(await activeButton.evaluate((button) => document.activeElement === button)).toBe(true);
    await page.close();
  });
}
