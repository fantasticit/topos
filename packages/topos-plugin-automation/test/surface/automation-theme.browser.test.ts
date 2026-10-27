import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

import { chromium } from 'playwright';
import { build, createServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let server: Awaited<ReturnType<typeof createServer>>;
let browser: Awaited<ReturnType<typeof chromium.launch>>;
let baseUrl: string;

beforeAll(async () => {
  const nodeEnv = process.env['NODE_ENV'];
  process.env['NODE_ENV'] = 'production';
  try {
    await build({
      configFile: path.resolve(packageRoot, 'vite.surface.config.ts'),
      mode: 'embedded',
      logLevel: 'silent',
    });
  } finally {
    if (nodeEnv === undefined) {
      delete process.env['NODE_ENV'];
    } else {
      process.env['NODE_ENV'] = nodeEnv;
    }
  }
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

for (const scheme of ['light', 'dark'] as const) {
  it(`真实独立入口在 ${scheme} 模式连接后同步绘制根背景与页签`, async () => {
    const page = await browser.newPage({ viewport: { width: 760, height: 680 } });
    await page.goto(`${baseUrl}test/automation-standalone-theme.html?scheme=${scheme}`);
    const surface = page.frameLocator('#surface');
    const inactive = surface.locator('.ant-tabs-tab').filter({ hasText: '任务模板' });
    await inactive.waitFor();
    const appearance = await inactive.evaluate((tab) => ({
      scheme: document.documentElement.dataset['scheme'],
      colorScheme: getComputedStyle(document.documentElement).colorScheme,
      rootBackground: getComputedStyle(document.body).backgroundColor,
      foreground: getComputedStyle(tab).color,
    }));
    expect(appearance.scheme).toBe(scheme);
    expect(appearance.colorScheme).toBe(scheme);
    expect(luminance(appearance.rootBackground) < 0.1).toBe(scheme === 'dark');
    expect(contrast(appearance.foreground, appearance.rootBackground)).toBeGreaterThanOrEqual(4.5);
    await page.close();
  });
}

it('嵌入构建在外观请求悬挂时仍使用宿主暗色并显示页面', async () => {
  const page = await browser.newPage({ viewport: { width: 760, height: 480 } });
  await page.route(/\/embedded-build\.js(?:\?.*)?$/u, async (route) => {
    await route.fulfill({
      contentType: 'text/javascript',
      body: readFileSync(path.join(packageRoot, 'dist/surface-app/embedded.js')),
    });
  });
  await page.goto(`${baseUrl}test/automation-embedded-theme.html?scheme=dark&pendingAppearance`);
  await page.locator('#root[data-ready="true"]').waitFor();
  const inactive = page.locator('.ant-tabs-tab').filter({ hasText: '任务模板' });
  const colors = await inactive.evaluate((tab) => ({
    foreground: getComputedStyle(tab).color,
    background: getComputedStyle(document.body).backgroundColor,
  }));
  expect(contrast(colors.foreground, colors.background)).toBeGreaterThanOrEqual(4.5);
  await page.close();
});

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
    expect(await inactive.locator('[role="tab"]').getAttribute('aria-selected')).toBe('true');
    const shots = process.env['TOPOS_AUTOMATION_TAB_SHOTS'];
    if (shots !== undefined) {
      await page.screenshot({ path: path.join(shots, `automation-tabs-${scheme}-${width}.png`) });
    }
    for (const label of ['运行记录', '我的任务']) {
      const next = tabs.filter({ hasText: label });
      await next.click();
      expect(await next.locator('[role="tab"]').getAttribute('aria-selected')).toBe('true');
    }
    const activeButton = tabs.filter({ hasText: '我的任务' }).locator('.ant-tabs-tab-btn');
    await activeButton.focus();
    expect(await activeButton.evaluate((button) => document.activeElement === button)).toBe(true);
    await page.close();
  });
}

it('极窄窗口中溢出的页签仍可选中', async () => {
  const page = await browser.newPage({ viewport: { width: 220, height: 480 } });
  await page.goto(`${baseUrl}test/automation-theme.html?scheme=dark`);
  await page.locator('#root[data-ready="true"]').waitFor();
  const navigation = page.locator('.ant-tabs-nav-wrap');
  expect(await navigation.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(
    true,
  );
  for (const label of ['我的任务', '任务模板', '运行记录']) {
    const tab = page.locator('.ant-tabs-tab').filter({ hasText: label });
    await tab.click({ timeout: 2000 });
    expect(await tab.locator('[role="tab"]').getAttribute('aria-selected')).toBe('true');
  }
  const first = page.locator('.ant-tabs-tab').filter({ hasText: '我的任务' });
  await first.click({ timeout: 2000 });
  expect(await first.locator('[role="tab"]').getAttribute('aria-selected')).toBe('true');
  await page.close();
});

for (const [start, next] of [
  ['light', 'dark'],
  ['dark', 'light'],
] as const) {
  it(`页面运行中从 ${start} 切到 ${next} 时页签跟随宿主`, async () => {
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
    expect(await tab.locator('[role="tab"]').getAttribute('aria-selected')).toBe('true');
    expect(await activeButton.evaluate((button) => document.activeElement === button)).toBe(true);
    await page.close();
  });
}

for (const [entry, name] of [
  ['automation-theme.html', '注入客户端页面'],
  ['automation-embedded-theme.html', '嵌入构建'],
] as const) {
  it(`${name}暗色新建弹窗与表单控件保持可读，运行中切换主题同步更新`, async () => {
    const page = await browser.newPage({ viewport: { width: 1480, height: 1200 } });
    if (entry === 'automation-embedded-theme.html') {
      await page.route(/\/embedded-build\.js(?:\?.*)?$/u, async (route) => {
        await route.fulfill({
          contentType: 'text/javascript',
          body: readFileSync(path.join(packageRoot, 'dist/surface-app/embedded.js')),
        });
      });
    }
    await page.goto(`${baseUrl}test/${entry}?scheme=dark`);
    await page.locator('#root[data-ready="true"]').waitFor();
    await page.getByRole('button', { name: '手动添加' }).click();
    const modal = page.locator('.ant-modal-container');
    const editor = page.locator('[data-automation-editor="true"]');
    await editor.waitFor();

    const appearance = async () =>
      editor.evaluate((element) => {
        const container = element.closest('.ant-modal-container');
        const title = element.querySelector('h2');
        const frequency = element.querySelector('.ant-segmented');
        const hour = element.querySelector('[data-automation-hour]');
        const minute = element.querySelector('[data-automation-minute]');
        const selected = frequency?.querySelector('.ant-segmented-item-selected');
        const unselected = frequency?.querySelector(
          '.ant-segmented-item:not(.ant-segmented-item-selected)',
        );
        if (
          container === null ||
          title === null ||
          frequency === null ||
          hour === null ||
          minute === null ||
          selected === null ||
          selected === undefined ||
          unselected === null ||
          unselected === undefined
        ) {
          throw new Error('新建弹窗缺少关键控件');
        }
        const backgroundOf = (node: Element): string => {
          for (
            let current: Element | null = node;
            current !== null;
            current = current.parentElement
          ) {
            const color = getComputedStyle(current).backgroundColor;
            if (color !== 'transparent' && !color.endsWith(', 0)')) {
              return color;
            }
          }
          return getComputedStyle(document.body).backgroundColor;
        };
        return {
          background: backgroundOf(container),
          title: getComputedStyle(title).color,
          titleBackground: backgroundOf(title),
          selectedText: getComputedStyle(selected).color,
          selectedBackground: backgroundOf(selected),
          unselectedText: getComputedStyle(unselected).color,
          unselectedBackground: backgroundOf(unselected),
          hourText: getComputedStyle(hour).color,
          hourBackground: backgroundOf(hour),
          minuteText: getComputedStyle(minute).color,
          minuteBackground: backgroundOf(minute),
        };
      });

    const dark = await appearance();
    expect(luminance(dark.background)).toBeLessThan(0.1);
    expect(luminance(dark.selectedBackground)).toBeLessThan(0.1);
    expect(luminance(dark.unselectedBackground)).toBeLessThan(0.1);
    expect(contrast(dark.title, dark.titleBackground)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(dark.selectedText, dark.selectedBackground)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(dark.unselectedText, dark.unselectedBackground)).toBeGreaterThanOrEqual(4.5);
    expect(luminance(dark.hourBackground)).toBeLessThan(0.1);
    expect(luminance(dark.minuteBackground)).toBeLessThan(0.1);
    expect(contrast(dark.hourText, dark.hourBackground)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(dark.minuteText, dark.minuteBackground)).toBeGreaterThanOrEqual(4.5);

    const shots = process.env['TOPOS_AUTOMATION_MODAL_SHOTS'];
    if (shots !== undefined && entry === 'automation-embedded-theme.html') {
      await expect
        .poll(async () =>
          page.locator('.ant-modal').evaluate((element) => getComputedStyle(element).opacity),
        )
        .toBe('1');
      await page.screenshot({ path: path.join(shots, 'automation-modal-dark.png') });
    }

    const name = editor.locator('[data-automation-name]');
    await name.fill('主题切换中的任务');
    await page.evaluate(() => {
      document.documentElement.dataset['scheme'] = 'light';
    });
    await expect.poll(async () => luminance((await appearance()).background)).toBeGreaterThan(0.8);
    await expect
      .poll(async () => {
        const light = await appearance();
        return Math.min(
          contrast(light.title, light.titleBackground),
          contrast(light.selectedText, light.selectedBackground),
          contrast(light.unselectedText, light.unselectedBackground),
          contrast(light.hourText, light.hourBackground),
          contrast(light.minuteText, light.minuteBackground),
        );
      })
      .toBeGreaterThanOrEqual(4.5);
    await expect
      .poll(async () => {
        const light = await appearance();
        return Math.min(
          luminance(light.selectedBackground),
          luminance(light.unselectedBackground),
          luminance(light.hourBackground),
          luminance(light.minuteBackground),
        );
      })
      .toBeGreaterThan(0.8);
    expect(await modal.count()).toBe(1);
    expect(await name.inputValue()).toBe('主题切换中的任务');
    await page.close();
  });
}

it('图片主题下任务卡让出背景，而暗色详情抽屉保持可读并跟随主题切换', async () => {
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  await page.route(/\/embedded-build\.js(?:\?.*)?$/u, async (route) => {
    await route.fulfill({
      contentType: 'text/javascript',
      body: readFileSync(path.join(packageRoot, 'dist/surface-app/embedded.js')),
    });
  });
  await page.goto(`${baseUrl}test/automation-embedded-theme.html?scheme=dark&task&wallpaper`);
  await page.locator('#root[data-ready="true"]').waitFor();
  const card = page.locator('.ant-card').first();
  expect(await page.locator('[data-automation-details="daily-brief"]').count()).toBe(1);
  await page.locator('[data-automation-details="daily-brief"]').click({ timeout: 2000 });
  const drawer = page.locator('.ant-drawer-section');
  await expect.poll(() => drawer.count(), { timeout: 2000 }).toBe(1);
  const colors = await drawer.evaluate((element) => {
    const title = element.querySelector('.ant-drawer-title');
    return {
      background: getComputedStyle(element).backgroundColor,
      foreground: title === null ? '' : getComputedStyle(title).color,
    };
  });
  expect(luminance(colors.background)).toBeLessThan(0.2);
  expect(contrast(colors.foreground, colors.background)).toBeGreaterThanOrEqual(4.5);
  expect(await card.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(
    'rgba(0, 0, 0, 0)',
  );
  const shots = process.env['TOPOS_THEME_SURFACE_SHOTS'];
  if (shots !== undefined) {
    await page.locator('.ant-drawer-content-wrapper').evaluate(async (element) => {
      await Promise.all(element.getAnimations().map((animation) => animation.finished));
    });
    await page.screenshot({
      path: path.join(shots, 'implementation-automation-dark-wallpaper.png'),
    });
  }
  await page.evaluate(() => {
    document.documentElement.dataset['scheme'] = 'light';
  });
  await expect
    .poll(async () =>
      luminance(await drawer.evaluate((element) => getComputedStyle(element).backgroundColor)),
    )
    .toBeGreaterThan(0.8);
  await page.close();
});
