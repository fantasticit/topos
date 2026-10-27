import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let server: ViteDevServer;
let baseUrl: string;

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    cacheDir: browserTestCacheDir(import.meta.url),
    resolve: {
      alias: {
        '@topos/plugin-ui-api': path.resolve(root, '../topos-plugin-ui-api/src/index.ts'),
        '@topos/ui/shared/theme/SurfaceConfigProvider.js': path.resolve(
          root,
          '../topos-ui/src/shared/theme/SurfaceConfigProvider.tsx',
        ),
        '@': path.join(root, 'src'),
      },
    },
    server: { host: '127.0.0.1', port: 0, cors: true },
  });
  await server.listen();
  baseUrl = server.resolvedUrls?.local[0] ?? '';
});

it.each([
  ['Chromium', chromium],
  ['WebKit', webkit],
] as const)('%s 等待隔离界面的 React 主题提交才显示首帧', async (_name, engine) => {
  const browser = await engine.launch();
  const page = await browser.newPage();
  try {
    await page.goto(`${baseUrl}test/plugin-appearance-preview.html?react=1`);
    const frame = page.frameLocator('[data-plugin-surface="fixture-appearance"]');
    await frame.locator('html[data-connected="true"][data-scheme="dark"]').waitFor();
    await frame.locator('html[data-theme-request="1"]').waitFor();
    expect(await page.locator('[data-surface-ready="true"]').count()).toBe(0);
    expect(await frame.locator('[data-themed-control]').count()).toBe(0);
    await frame.locator('html').evaluate(() => window.releaseThemeRender?.());
    await frame.locator('html[data-theme-committed="dark:on:1"]').waitFor();
    await page.locator('[data-surface-ready="true"]').waitFor();
    expect(await frame.locator('[data-themed-control]').count()).toBe(1);
  } finally {
    await page.close();
    await browser.close();
  }
});

it.each([
  ['Chromium', chromium],
  ['WebKit', webkit],
] as const)('%s 已提交同值主题后仍确认新的推送序号', async (_name, engine) => {
  const browser = await engine.launch();
  const page = await browser.newPage();
  await page.addInitScript(() => {
    const state = window as typeof window & { appearancePort?: MessagePort };
    const original = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (
      message: unknown,
      transfer?: Transferable[] | StructuredSerializeOptions,
    ) {
      if (
        window.top === window &&
        (message as { kind?: string } | null)?.kind === 'topos.surface.appearance' &&
        state.appearancePort === undefined
      ) {
        state.appearancePort = this;
        this.addEventListener('message', (event) => {
          const revision = (event.data as { revision?: number }).revision;
          if (revision === 999) {
            document.documentElement.dataset['repeatAck'] = 'true';
          }
          if (revision === 1001) {
            document.documentElement.dataset['burstAck'] = 'true';
          }
        });
      }
      Reflect.apply(original, this, [message, transfer]);
    };
  });
  try {
    await page.goto(`${baseUrl}test/plugin-appearance-preview.html?react=1`);
    const frame = page.frameLocator('[data-plugin-surface="fixture-appearance"]');
    await frame.locator('html[data-connected="true"]').waitFor();
    await frame.locator('html').evaluate(() => window.releaseThemeRender?.());
    await frame.locator('html[data-theme-committed="dark:on:1"]').waitFor();
    await page.locator('[data-surface-ready="true"]').waitFor();
    await page.evaluate(() => {
      const state = window as typeof window & { appearancePort?: MessagePort };
      state.appearancePort?.postMessage({
        kind: 'topos.surface.appearance',
        scheme: 'dark',
        backgroundImage: 'on',
        revision: 999,
      });
    });
    await page.locator('html[data-repeat-ack="true"]').waitFor({ timeout: 2_000 });
    await page.evaluate(() => {
      const state = window as typeof window & { appearancePort?: MessagePort };
      state.appearancePort?.postMessage({
        kind: 'topos.surface.appearance',
        scheme: 'light',
        backgroundImage: 'off',
        revision: 1000,
      });
      state.appearancePort?.postMessage({
        kind: 'topos.surface.appearance',
        scheme: 'dark',
        backgroundImage: 'on',
        revision: 1001,
      });
    });
    await page.locator('html[data-burst-ack="true"]').waitFor({ timeout: 2_000 });
    await frame.locator('html[data-theme-committed="dark:on:4"]').waitFor();
  } finally {
    await page.close();
    await browser.close();
  }
});

afterAll(async () => {
  await server?.close();
});

it.each([
  ['Chromium', chromium],
  ['WebKit', webkit],
] as const)(
  '%s 隔离 iframe 在首次连接、插件迟到绘制和宿主运行中切换时同步外观',
  async (_name, engine) => {
    const browser = await engine.launch();
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') {
        errors.push(message.text());
      }
    });
    try {
      await page.goto(`${baseUrl}test/plugin-appearance-preview.html`);
      const frame = page.frameLocator('[data-plugin-surface="fixture-appearance"]');
      const expectWallpaperLayers = async () => {
        const backgrounds = await page
          .locator('[data-surface-ready="true"]')
          .evaluate((surface) => ({
            wallpaper: getComputedStyle(document.documentElement).backgroundImage,
            body: getComputedStyle(document.body).backgroundColor,
            bodyImage: getComputedStyle(document.body).backgroundImage,
            root: getComputedStyle(document.getElementById('root')!).backgroundColor,
            rootImage: getComputedStyle(document.getElementById('root')!).backgroundImage,
            surface: getComputedStyle(surface).backgroundColor,
            surfaceImage: getComputedStyle(surface).backgroundImage,
            frame: getComputedStyle(surface.querySelector('iframe')!).backgroundColor,
            frameImage: getComputedStyle(surface.querySelector('iframe')!).backgroundImage,
          }));
        expect(backgrounds.wallpaper).not.toBe('none');
        expect(backgrounds).toMatchObject({
          body: 'rgba(0, 0, 0, 0)',
          bodyImage: 'none',
          root: 'rgba(0, 0, 0, 0)',
          rootImage: 'none',
          surface: 'rgba(0, 0, 0, 0)',
          surfaceImage: 'none',
          frame: 'rgba(0, 0, 0, 0)',
          frameImage: 'none',
        });
        expect(
          await frame.locator('html').evaluate((root) => ({
            root: getComputedStyle(root).backgroundColor,
            rootImage: getComputedStyle(root).backgroundImage,
            body: getComputedStyle(root.ownerDocument.body).backgroundColor,
            bodyImage: getComputedStyle(root.ownerDocument.body).backgroundImage,
          })),
        ).toEqual({
          root: 'rgba(0, 0, 0, 0)',
          rootImage: 'none',
          body: 'rgba(0, 0, 0, 0)',
          bodyImage: 'none',
        });
      };
      try {
        await frame
          .locator('html[data-late-paint="done"][data-scheme="dark"][data-bg-image="on"]')
          .waitFor({ timeout: 5_000 });
        await page.locator('[data-surface-ready="true"]').waitFor();
      } catch {
        throw new Error(
          JSON.stringify({
            body: (await page.locator('body').innerText()).slice(0, 600),
            errors,
            frames: await Promise.all(
              page.frames().map(async (one) => ({
                url: one.url(),
                root: await one
                  .locator('html')
                  .evaluate((root) => ({
                    scheme: (root as HTMLElement).dataset['scheme'],
                    backgroundImage: (root as HTMLElement).dataset['bgImage'],
                    latePaint: (root as HTMLElement).dataset['latePaint'],
                  }))
                  .catch(() => 'unavailable'),
              })),
            ),
          }),
        );
      }
      await expectWallpaperLayers();
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      await page.evaluate(() => {
        document.documentElement.dataset['scheme'] = 'light';
        document.documentElement.dataset['bgImage'] = 'off';
      });
      await frame.locator('html[data-scheme="light"][data-bg-image="off"]').waitFor();
      expect(
        await page.evaluate(() => getComputedStyle(document.documentElement).backgroundImage),
      ).toBe('none');
      expect(await page.locator('[data-surface-ready="true"]').count()).toBe(1);
      await page.evaluate(() => {
        document.documentElement.dataset['scheme'] = 'dark';
        document.documentElement.dataset['bgImage'] = 'on';
      });
      await frame.locator('html[data-scheme="dark"][data-bg-image="on"]').waitFor();
      await expectWallpaperLayers();
      expect(await page.locator('[data-surface-ready="true"]').count()).toBe(1);
    } finally {
      await page.close();
      await browser.close();
    }
  },
);

it.each([
  ['Chromium', chromium],
  ['WebKit', webkit],
] as const)('%s 图片主题下插件状态层保持透明', async (_name, engine) => {
  const browser = await engine.launch();
  const page = await browser.newPage();
  try {
    await page.goto(`${baseUrl}test/plugin-appearance-preview.html?no-bridge`);
    const state = page.locator('[data-surface-state="degraded"]');
    await state.waitFor();
    const backgrounds = await state.evaluate((node) => ({
      wallpaper: getComputedStyle(document.documentElement).backgroundImage,
      body: getComputedStyle(document.body).backgroundColor,
      bodyImage: getComputedStyle(document.body).backgroundImage,
      root: getComputedStyle(document.getElementById('root')!).backgroundColor,
      rootImage: getComputedStyle(document.getElementById('root')!).backgroundImage,
      state: getComputedStyle(node).backgroundColor,
      stateImage: getComputedStyle(node).backgroundImage,
    }));
    expect(backgrounds.wallpaper).not.toBe('none');
    expect(backgrounds).toMatchObject({
      body: 'rgba(0, 0, 0, 0)',
      bodyImage: 'none',
      root: 'rgba(0, 0, 0, 0)',
      rootImage: 'none',
      state: 'rgba(0, 0, 0, 0)',
      stateImage: 'none',
    });
  } finally {
    await browser.close();
  }
});

it.each([
  ['Chromium', chromium],
  ['WebKit', webkit],
] as const)('%s 首次显示时拒绝暗亮暗切换中的旧确认', async (_name, engine) => {
  const browser = await engine.launch();
  const page = await browser.newPage();
  await page.addInitScript(() => {
    const state = window as typeof window & {
      appearanceGate?: {
        pushes: number;
        ready: Array<() => void>;
        releaseThird: (() => void) | undefined;
      };
    };
    const gate = {
      pushes: 0,
      ready: [] as Array<() => void>,
      releaseThird: undefined as (() => void) | undefined,
    };
    state.appearanceGate = gate;
    const post = MessagePort.prototype.postMessage;
    const intercept = function (
      this: MessagePort,
      message: unknown,
      transfer?: Transferable[] | StructuredSerializeOptions,
    ) {
      const kind = (message as { kind?: string } | null)?.kind;
      const send = () => Reflect.apply(post, this, [message, transfer]);
      if (window === window.parent && kind === 'topos.surface.appearance') {
        gate.pushes += 1;
        if (gate.pushes === 3) {
          gate.releaseThird = send;
          return;
        }
      }
      if (window !== window.parent && kind === 'topos.surface.appearance-ready') {
        gate.ready.push(send);
        return;
      }
      send();
    };
    MessagePort.prototype.postMessage = intercept as MessagePort['postMessage'];
  });
  try {
    await page.goto(`${baseUrl}test/plugin-appearance-preview.html`);
    const frame = page.frameLocator('[data-plugin-surface="fixture-appearance"]');
    await frame.locator('html[data-late-paint="done"][data-scheme="dark"]').waitFor();
    await frame.locator('html').evaluate(() => {
      const gate = (window as typeof window & { appearanceGate?: { ready: Array<() => void> } })
        .appearanceGate;
      if (gate?.ready.length !== 1) {
        throw new Error('首次确认未被截留');
      }
    });
    await page.evaluate(() => {
      document.documentElement.dataset['scheme'] = 'light';
      document.documentElement.dataset['bgImage'] = 'off';
    });
    await frame.locator('html[data-scheme="light"][data-bg-image="off"]').waitFor();
    await page.evaluate(() => {
      document.documentElement.dataset['scheme'] = 'dark';
      document.documentElement.dataset['bgImage'] = 'on';
    });
    await page.waitForFunction(
      () =>
        (window as typeof window & { appearanceGate?: { pushes: number } }).appearanceGate
          ?.pushes === 3,
    );
    await frame.locator('html').evaluate(() => {
      (
        window as typeof window & { appearanceGate?: { ready: Array<() => void> } }
      ).appearanceGate?.ready[0]?.();
    });
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    expect(await page.locator('[data-surface-ready="true"]').count()).toBe(0);
    expect(await frame.locator('html[data-scheme="light"]').count()).toBe(1);
    await page.evaluate(() => {
      (
        window as typeof window & { appearanceGate?: { releaseThird?: () => void } }
      ).appearanceGate?.releaseThird?.();
    });
    await frame.locator('html[data-scheme="dark"][data-bg-image="on"]').waitFor();
    await frame.locator('html').evaluate(() => {
      (
        window as typeof window & { appearanceGate?: { ready: Array<() => void> } }
      ).appearanceGate?.ready[2]?.();
    });
    await page.locator('[data-surface-ready="true"]').waitFor();
  } finally {
    await page.close();
    await browser.close();
  }
});

it.each([
  ['Chromium', chromium],
  ['WebKit', webkit],
] as const)('%s 接收确认后、首次显示提交前换色仍等待新确认', async (_name, engine) => {
  const browser = await engine.launch();
  const page = await browser.newPage();
  await page.addInitScript(() => {
    if (window !== window.parent) {
      const post = MessagePort.prototype.postMessage;
      const intercept = function (
        this: MessagePort,
        message: unknown,
        options?: Transferable[] | StructuredSerializeOptions,
      ) {
        if (
          (message as { kind?: string; revision?: number } | null)?.kind ===
            'topos.surface.appearance-ready' &&
          (message as { revision?: number }).revision === 2
        ) {
          (window as typeof window & { releaseSecond?: () => void }).releaseSecond = () =>
            Reflect.apply(post, this, [message, options]);
          return;
        }
        Reflect.apply(post, this, [message, options]);
      };
      MessagePort.prototype.postMessage = intercept as MessagePort['postMessage'];
      return;
    }
    const descriptor = Object.getOwnPropertyDescriptor(MessagePort.prototype, 'onmessage');
    if (descriptor?.set === undefined || descriptor.get === undefined) {
      throw new Error('无法截取 MessagePort 确认');
    }
    const original = descriptor.set;
    Object.defineProperty(MessagePort.prototype, 'onmessage', {
      configurable: true,
      get: descriptor.get,
      set(this: MessagePort, handler: ((event: MessageEvent) => void) | null) {
        if (handler === null) {
          original.call(this, null);
          return;
        }
        original.call(this, (event: MessageEvent) => {
          handler.call(this, event);
          const ready = event.data as { kind?: string; revision?: number } | null;
          if (ready?.kind === 'topos.surface.appearance-ready' && ready.revision === 1) {
            document.documentElement.dataset['scheme'] = 'light';
            document.documentElement.dataset['bgImage'] = 'off';
            document.documentElement.dataset['ackSwitched'] = 'done';
          }
        });
      },
    });
  });
  try {
    await page.goto(`${baseUrl}test/plugin-appearance-preview.html`);
    const frame = page.frameLocator('[data-plugin-surface="fixture-appearance"]');
    await page.locator('html[data-ack-switched="done"]').waitFor();
    await frame.locator('html[data-scheme="light"][data-bg-image="off"]').waitFor();
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    expect(await page.locator('[data-surface-ready="true"]').count()).toBe(0);
    await frame.locator('html').evaluate(() => {
      (window as typeof window & { releaseSecond?: () => void }).releaseSecond?.();
    });
    await page.locator('[data-surface-ready="true"]').waitFor();
  } finally {
    await page.close();
    await browser.close();
  }
});

it.each([
  ['Chromium', chromium],
  ['WebKit', webkit],
] as const)('%s 首次可见提交后、首次绘制前换色会撤下旧确认', async (_name, engine) => {
  const browser = await engine.launch();
  const page = await browser.newPage();
  await page.addInitScript(() => {
    if (window !== window.parent) {
      const post = MessagePort.prototype.postMessage;
      MessagePort.prototype.postMessage = function (
        message: unknown,
        options?: Transferable[] | StructuredSerializeOptions,
      ) {
        if (
          (message as { kind?: string; revision?: number } | null)?.kind ===
            'topos.surface.appearance-ready' &&
          (message as { revision?: number }).revision === 2
        ) {
          (window as typeof window & { releaseSecond?: () => void }).releaseSecond = () =>
            Reflect.apply(post, this, [message, options]);
          return;
        }
        Reflect.apply(post, this, [message, options]);
      };
      return;
    }
    document.addEventListener('DOMContentLoaded', () => {
      const observer = new MutationObserver(() => {
        const root = document.documentElement;
        if (root.dataset['switchedBeforePaint'] === 'done') {
          return;
        }
        if (document.querySelector('[data-surface-ready="true"]') === null) {
          return;
        }
        root.dataset['switchedBeforePaint'] = 'done';
        root.dataset['scheme'] = 'light';
        root.dataset['bgImage'] = 'off';
        observer.disconnect();
      });
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-surface-ready'],
        subtree: true,
      });
    });
  });
  try {
    await page.goto(`${baseUrl}test/plugin-appearance-preview.html`);
    const frame = page.frameLocator('[data-plugin-surface="fixture-appearance"]');
    await page.locator('html[data-switched-before-paint="done"]').waitFor();
    await frame.locator('html[data-scheme="light"][data-bg-image="off"]').waitFor();
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    expect(await page.locator('[data-surface-ready="true"]').count()).toBe(0);
    await frame.locator('html').evaluate(() => {
      (window as typeof window & { releaseSecond?: () => void }).releaseSecond?.();
    });
    await page.locator('[data-surface-ready="true"]').waitFor();
  } finally {
    await page.close();
    await browser.close();
  }
});
