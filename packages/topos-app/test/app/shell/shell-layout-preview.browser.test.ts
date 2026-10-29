import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { TEST_ALIAS } from '@/../vitest.alias.js';
import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
let server: ViteDevServer;
let browser: Browser;
let baseUrl: string;

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    cacheDir: browserTestCacheDir(import.meta.url),
    plugins: [react()],
    resolve: { alias: { ...TEST_ALIAS } },
    optimizeDeps: { entries: ['test/shell-layout-preview.html'] },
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

async function open(
  platform: 'macos' | 'windows',
  options: {
    theme?: 'light' | 'dark';
    width?: number;
    height?: number;
    sidebar?: 'expanded' | 'collapsed';
    content?: 'conversation' | 'pane';
    modal?: 'open' | 'closed';
    inspector?: 'open' | 'closed';
    connected?: boolean;
    translucency?: 'native' | 'none';
    reduced?: boolean;
  } = {},
): Promise<Page> {
  const {
    theme = 'light',
    width = 1440,
    height = 900,
    sidebar = 'expanded',
    content = 'conversation',
    modal = 'closed',
    inspector = 'open',
    connected = true,
    translucency = 'none',
    reduced = false,
  } = options;
  const page = await browser.newPage({ viewport: { width, height } });
  await page.goto(
    `${baseUrl}test/shell-layout-preview.html?platform=${platform}&theme=${theme}&sidebar=${sidebar}&content=${content}&modal=${modal}&inspector=${inspector}&connected=${connected}&translucency=${translucency}&reduced=${reduced}`,
  );

  await page.locator('[data-shell-titlebar]').waitFor();
  return page;
}

/** 标题栏、侧栏与文档根三处的计算背景（颜色 + 图像），只用于两两比较。 */
async function readSurfaces(page: Page) {
  return page.evaluate(() => {
    const titlebar = document.querySelector<HTMLElement>('[data-shell-titlebar]');
    const sider = document.querySelector<HTMLElement>('.ant-layout-sider');
    if (titlebar === null || sider === null) {
      throw new Error('桌面框架夹具缺少标题栏或侧栏');
    }
    const of = (node: Element) => {
      const style = getComputedStyle(node);
      return { color: style.backgroundColor, image: style.backgroundImage };
    };
    return { titlebar: of(titlebar), sider: of(sider), root: of(document.documentElement) };
  });
}

function requireValue<T>(value: T | null, label: string): T {
  if (value === null) {
    throw new Error(`桌面框架夹具缺少${label}几何`);
  }
  return value;
}

describe('跨平台桌面框架', () => {
  it.each(['expanded', 'collapsed'] as const)(
    'macOS 独立页面在侧栏 %s 时都从窗口控制带下方开始',
    async (sidebar) => {
      const page = await open('macos', { sidebar, content: 'pane' });
      const titlebar = await page.locator('[data-shell-titlebar]').boundingBox();
      const title = await page.locator('[data-testid="workbar-title"]').boundingBox();
      const workbar = await page.locator('[data-workbar]').boundingBox();
      const body = await page.locator('[data-pane-body]').boundingBox();
      const firstControl = await page.locator('[data-pane-first-control]').boundingBox();

      expect(title?.y).toBeGreaterThanOrEqual((titlebar?.y ?? 0) + (titlebar?.height ?? 0));
      expect(body?.y).toBeGreaterThanOrEqual((workbar?.y ?? 0) + (workbar?.height ?? 0));
      expect(Math.abs((firstControl?.x ?? 0) - (title?.x ?? 0))).toBeLessThanOrEqual(1);
      if (sidebar === 'collapsed') {
        expect(title?.x).toBeLessThanOrEqual(64);
      }
      await page.close();
    },
  );

  it('macOS 侧栏收起后为独立页面额外保留顶部呼吸', async () => {
    const expanded = await open('macos', { sidebar: 'expanded', content: 'pane' });
    const collapsed = await open('macos', { sidebar: 'collapsed', content: 'pane' });
    const expandedTitle = await expanded.locator('[data-testid="workbar-title"]').boundingBox();
    const collapsedTitle = await collapsed.locator('[data-testid="workbar-title"]').boundingBox();
    const expandedBody = await expanded.locator('[data-pane-body]').boundingBox();
    const collapsedBody = await collapsed.locator('[data-pane-body]').boundingBox();

    expect((collapsedTitle?.y ?? 0) - (expandedTitle?.y ?? 0)).toBe(12);
    expect((collapsedBody?.y ?? 0) - (expandedBody?.y ?? 0)).toBe(12);

    await expanded.close();
    await collapsed.close();
  });

  it.each(['macos', 'windows'] as const)(
    '%s 独立页面滚动后仍在标题底部保留固定留白',
    async (platform) => {
      const page = await open(platform, { content: 'pane' });
      const pane = page.locator('[data-pane-body]');

      await pane.evaluate((node) => {
        node.scrollTop = 320;
      });

      const title = await page.locator('[data-testid="workbar-title"]').boundingBox();
      const paneBox = await pane.boundingBox();
      const gap = (paneBox?.y ?? 0) - ((title?.y ?? 0) + (title?.height ?? 0));

      expect(await pane.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
      expect(gap).toBe(16);
      await page.close();
    },
  );

  it('macOS 为系统红绿灯留出顶部左侧区域', async () => {
    const page = await open('macos');
    const titlebar = await page.locator('[data-shell-titlebar]').boundingBox();
    const firstTool = await page
      .locator('[data-shell-titlebar-tools] button')
      .first()
      .boundingBox();
    const workbar = await page.locator('[data-workbar]').boundingBox();
    const previewHeader = await page.locator('[data-inspector-header]').boundingBox();
    const brand = await page.locator('[data-brand-lockup]').boundingBox();

    expect(titlebar?.height).toBe(48);
    expect(firstTool?.x).toBeGreaterThan(69);
    expect((firstTool?.y ?? 0) + (firstTool?.height ?? 0) / 2).toBe(24);
    expect(workbar?.y).toBe(titlebar?.y);
    expect(previewHeader?.y).toBe(titlebar?.y);
    expect(brand?.y).toBeGreaterThanOrEqual((titlebar?.y ?? 0) + (titlebar?.height ?? 0));
    expect((brand?.y ?? 0) - ((titlebar?.y ?? 0) + (titlebar?.height ?? 0))).toBe(8);
    expect(await page.locator('[data-native-window-controls]').count()).toBe(0);
    await page.close();
  });

  it.each(['expanded', 'collapsed'] as const)(
    'Windows 侧栏 %s 时由主体独占框架边界',
    async (sidebar) => {
      const page = await open('windows', { sidebar });
      const styles = await page.evaluate(() => {
        const titlebar = document.querySelector<HTMLElement>('[data-shell-titlebar]');
        const sider = document.querySelector<HTMLElement>('.ant-layout-sider');
        const main = document.querySelector<HTMLElement>('main');
        if (titlebar === null || sider === null || main === null) {
          throw new Error('桌面框架夹具缺少标题栏、侧栏或主体');
        }
        const titlebarStyle = getComputedStyle(titlebar);
        const siderStyle = getComputedStyle(sider);
        const siderEdgeStyle = getComputedStyle(sider, '::after');
        const mainStyle = getComputedStyle(main);
        const titlebarRect = titlebar.getBoundingClientRect();
        const siderRect = sider.getBoundingClientRect();
        const mainRect = main.getBoundingClientRect();
        return {
          titlebar: {
            height: titlebarRect.height,
            borderBottomWidth: titlebarStyle.borderBottomWidth,
            boxShadow: titlebarStyle.boxShadow,
          },
          sider: {
            right: siderRect.right,
            boxShadow: siderStyle.boxShadow,
            edgeContent: siderEdgeStyle.content,
          },
          main: {
            x: mainRect.x,
            y: mainRect.y,
            borderTopWidth: mainStyle.borderTopWidth,
            borderLeftWidth: mainStyle.borderLeftWidth,
            borderRightWidth: mainStyle.borderRightWidth,
            borderBottomWidth: mainStyle.borderBottomWidth,
            borderTopLeftRadius: mainStyle.borderTopLeftRadius,
          },
        };
      });

      expect(styles.titlebar).toEqual({
        height: 36,
        borderBottomWidth: '0px',
        boxShadow: 'none',
      });
      expect(styles.sider.boxShadow).toBe('none');
      expect(styles.sider.edgeContent).toBe('none');
      expect(styles.main).toMatchObject({
        y: 36,
        borderTopWidth: '1px',
        borderLeftWidth: '1px',
        borderRightWidth: '0px',
        borderBottomWidth: '0px',
        borderTopLeftRadius: '10px',
      });
      expect(styles.main.x).toBe(styles.sider.right);

      const cornerHit = await page.locator('main').evaluate((main) => {
        const bounds = main.getBoundingClientRect();
        const probe = main.querySelector<HTMLElement>('[data-main-corner-probe]');
        const outside = document.elementFromPoint(bounds.x + 2, bounds.y + 2);
        const inside = document.elementFromPoint(bounds.x + 12, bounds.y + 12);
        return {
          outsideHitsProbe: outside === probe || probe?.contains(outside) === true,
          insideHitsProbe: inside === probe || probe?.contains(inside) === true,
        };
      });
      expect(cornerHit).toEqual({ outsideHitsProbe: false, insideHitsProbe: true });
      await page.close();
    },
  );

  /*
   * 「标题栏与侧栏属于同一层窗口底」（`layout.module.css` Windows 段）。暗色档曾经一条近纯黑
   * 的 36px 带压在深灰侧栏上（`topos-windows-titlebar-surface`）。只比两处是否**相等**，
   * 不断言是哪个颜色——那是 token 的事。
   */
  it.each(['light', 'dark'] as const)('Windows %s 标题栏与侧栏同为一层窗口底', async (theme) => {
    const page = await open('windows', { theme });
    const surfaces = await page.evaluate(() => {
      const titlebar = document.querySelector<HTMLElement>('[data-shell-titlebar]');
      const sider = document.querySelector<HTMLElement>('.ant-layout-sider');
      if (titlebar === null || sider === null) {
        throw new Error('桌面框架夹具缺少标题栏或侧栏');
      }
      const of = (node: HTMLElement) => {
        const style = getComputedStyle(node);
        return { color: style.backgroundColor, image: style.backgroundImage };
      };
      return { titlebar: of(titlebar), sider: of(sider) };
    });

    expect(surfaces.titlebar).toEqual(surfaces.sider);
    await page.close();
  });

  /*
   * Windows 11 Mica（`topos-windows-mica-sidebar`）：标题栏与侧栏都不铺底，露出窗口材质；
   * 降低透明度时两者一起回到实色档那一个底。全部是两两比较，不断言色值。
   */
  it.each(['light', 'dark'] as const)(
    'Windows %s 原生材质下标题栏与侧栏都不遮挡材质',
    async (theme) => {
      const page = await open('windows', { theme, translucency: 'native' });
      const surfaces = await readSurfaces(page);

      expect(surfaces.titlebar).toEqual(surfaces.sider);
      expect(surfaces.sider).toEqual(surfaces.root);
      await page.close();
    },
  );

  it.each(['light', 'dark'] as const)(
    'Windows %s 降低透明度时标题栏与侧栏一起回到实色窗口底',
    async (theme) => {
      const reduced = await open('windows', { theme, translucency: 'native', reduced: true });
      const solid = await open('windows', { theme });
      const reducedSurfaces = await readSurfaces(reduced);
      const solidSurfaces = await readSurfaces(solid);

      expect(reducedSurfaces.titlebar).toEqual(reducedSurfaces.sider);
      expect(reducedSurfaces.sider).toEqual(solidSurfaces.sider);
      await reduced.close();
      await solid.close();
    },
  );

  it('Windows 系统要求更高对比度时标题栏与侧栏一起回到实色窗口底', async () => {
    const page = await open('windows', { translucency: 'native' });
    const solid = await open('windows');
    await page.emulateMedia({ contrast: 'more' });
    const surfaces = await readSurfaces(page);

    expect(surfaces.titlebar).toEqual(surfaces.sider);
    expect(surfaces.sider).toEqual((await readSurfaces(solid)).sider);
    await page.close();
    await solid.close();
  });

  it('Windows 的材质规则不改变 macOS 原生材质侧栏', async () => {
    const mac = await open('macos', { translucency: 'native' });
    const win = await open('windows', { translucency: 'native' });

    expect((await readSurfaces(mac)).sider).not.toEqual((await readSurfaces(win)).sider);
    await mac.close();
    await win.close();
  });

  it('Windows 主体边界不泄漏到 macOS 单层框架', async () => {
    const page = await open('macos');
    const styles = await page.locator('main').evaluate((main) => {
      const style = getComputedStyle(main);
      return {
        borderTopWidth: style.borderTopWidth,
        borderLeftWidth: style.borderLeftWidth,
        borderTopLeftRadius: style.borderTopLeftRadius,
      };
    });

    expect(styles).toEqual({
      borderTopWidth: '0px',
      borderLeftWidth: '0px',
      borderTopLeftRadius: '0px',
    });
    await page.close();
  });

  it('macOS 收起侧栏后任务标题让出控制区且四个顶部入口保持可用', async () => {
    const page = await open('macos', { sidebar: 'collapsed' });
    const thread = await page.locator('[data-workbar-thread]').boundingBox();
    const buttons = page.locator('[data-shell-titlebar-tools] button');

    expect(thread?.x).toBeGreaterThanOrEqual(236);
    expect(await buttons.count()).toBe(4);
    for (const button of await buttons.all()) {
      expect(
        await button.evaluate((control) => {
          const bounds = control.getBoundingClientRect();
          const hit = document.elementFromPoint(
            bounds.x + bounds.width / 2,
            bounds.y + bounds.height / 2,
          );
          return control === hit || control.contains(hit);
        }),
      ).toBe(true);
    }

    await buttons.nth(0).click();
    expect(await page.locator('html').getAttribute('data-shell-action')).toBe('toggle-sidebar');
    await buttons.nth(1).click();
    expect(await page.locator('html').getAttribute('data-shell-action')).toBe('search');
    await buttons.nth(2).click();
    expect(await page.locator('html').getAttribute('data-shell-action')).toBe('new-task');
    await buttons.nth(3).click();
    await page.getByText('设置', { exact: true }).click();
    expect(await page.locator('html').getAttribute('data-shell-action')).toBe('settings');
    await page.close();
  });

  it.each(['macos', 'windows'] as const)('%s 文件预览入口贴近任务标题行右缘', async (platform) => {
    const page = await open(platform);
    const workbar = await page.locator('[data-workbar]').boundingBox();
    const toggle = await page.locator('[data-inspector-toggle]').boundingBox();

    expect(toggle?.width).toBe(32);
    expect(toggle?.height).toBe(32);
    expect(
      (workbar?.x ?? 0) + (workbar?.width ?? 0) - ((toggle?.x ?? 0) + (toggle?.width ?? 0)),
    ).toBe(16);
    await page.close();
  });

  it.each([
    { platform: 'macos', width: 1440, sidebar: 'expanded', theme: 'light', inspector: 'open' },
    { platform: 'macos', width: 800, sidebar: 'collapsed', theme: 'dark', inspector: 'open' },
    { platform: 'macos', width: 600, sidebar: 'collapsed', theme: 'dark', inspector: 'closed' },
    { platform: 'windows', width: 1440, sidebar: 'expanded', theme: 'light', inspector: 'open' },
  ] as const)(
    '$platform $width 对话标题居中并避开操作区',
    async ({ platform, width, sidebar, theme, inspector }) => {
      const page = await open(platform, { width, sidebar, theme, inspector });
      const content = await page.locator('[data-workbar-content]').boundingBox();
      const title = await page.locator('[data-workbar-thread]').boundingBox();
      const actions = await page.locator('[data-workbar-actions]').boundingBox();

      expect(content).not.toBeNull();
      expect(title).not.toBeNull();
      expect(actions).not.toBeNull();
      expect(await page.locator('[data-workbar-actions] button').count()).toBe(2);
      if (width !== 800) {
        expect(
          Math.abs(
            (title?.x ?? 0) +
              (title?.width ?? 0) / 2 -
              ((content?.x ?? 0) + (content?.width ?? 0) / 2),
          ),
        ).toBeLessThanOrEqual(1);
      }
      expect((title?.x ?? 0) + (title?.width ?? 0)).toBeLessThanOrEqual(actions?.x ?? 0);
      expect(
        await page.locator('[data-workbar-thread]').evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          const hit = document.elementFromPoint(
            bounds.x + bounds.width / 2,
            bounds.y + bounds.height / 2,
          );
          return element === hit || element.contains(hit);
        }),
      ).toBe(true);

      await page.locator('[data-workbar-thread] > span').evaluate((element) => {
        element.textContent =
          '生成一个南京旅游攻略的 Word 文档，包含交通、住宿、景点和每日行程安排，并附上详细预算与注意事项';
      });
      const longTitle = await page.locator('[data-workbar-thread]').boundingBox();
      if (width !== 800) {
        expect(
          Math.abs(
            (longTitle?.x ?? 0) +
              (longTitle?.width ?? 0) / 2 -
              ((content?.x ?? 0) + (content?.width ?? 0) / 2),
          ),
        ).toBeLessThanOrEqual(1);
      }
      expect((longTitle?.x ?? 0) + (longTitle?.width ?? 0)).toBeLessThanOrEqual(actions?.x ?? 0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      const truncation = await page.locator('[data-workbar-thread] > span').evaluate((element) => ({
        overflows: element.scrollWidth > element.clientWidth,
        overflowMarker: getComputedStyle(element).textOverflow,
      }));
      expect(truncation).toEqual({ overflows: true, overflowMarker: 'ellipsis' });
      await page.close();
    },
  );

  it('断连提示在极窄对话列中不遮挡标题', async () => {
    const page = await open('macos', {
      width: 800,
      sidebar: 'collapsed',
      theme: 'dark',
      connected: false,
    });
    const status = await page.locator('[data-testid="workbar-status"]').boundingBox();
    const statusIcon = await page.locator('[data-testid="workbar-status"] svg').boundingBox();
    const title = await page.locator('[data-workbar-thread]').boundingBox();
    const actions = await page.locator('[data-workbar-actions]').boundingBox();

    expect(status).not.toBeNull();
    expect(statusIcon).not.toBeNull();
    expect(title).not.toBeNull();
    expect(actions).not.toBeNull();
    expect((status?.x ?? 0) + (status?.width ?? 0)).toBeLessThanOrEqual(title?.x ?? 0);
    expect(statusIcon?.width).toBeGreaterThanOrEqual(12);
    expect(statusIcon?.x).toBeGreaterThanOrEqual(status?.x ?? 0);
    expect((statusIcon?.x ?? 0) + (statusIcon?.width ?? 0)).toBeLessThanOrEqual(
      (status?.x ?? 0) + (status?.width ?? 0),
    );
    expect((title?.x ?? 0) + (title?.width ?? 0)).toBeLessThanOrEqual(actions?.x ?? 0);

    const buttons = page.locator('[data-workbar-actions] button');
    expect(await buttons.count()).toBe(2);
    for (const button of await buttons.all()) {
      const bounds = requireValue(await button.boundingBox(), '操作按钮');
      expect(bounds.width).toBeGreaterThanOrEqual(32);
      expect(bounds.height).toBeGreaterThanOrEqual(32);
      expect(
        await button.evaluate((control) => {
          const bounds = control.getBoundingClientRect();
          const hit = document.elementFromPoint(
            bounds.x + bounds.width / 2,
            bounds.y + bounds.height / 2,
          );
          return control === hit || control.contains(hit);
        }),
      ).toBe(true);
    }
    await buttons.nth(0).click();
    expect(await page.locator('html').getAttribute('data-workbar-action')).toBe('overlay');
    await buttons.nth(1).click();
    expect(await page.locator('html').getAttribute('data-workbar-action')).toBe('inspector');

    for (const [index, key, action] of [
      [0, 'Enter', 'overlay'],
      [1, 'Space', 'inspector'],
    ] as const) {
      await page.locator('html').evaluate((element) => {
        delete element.dataset.workbarAction;
      });
      await buttons.nth(index).focus();
      await page.keyboard.press(key);
      expect(await page.locator('html').getAttribute('data-workbar-action')).toBe(action);
    }
    await page.close();
  });

  it('设置弹窗的命中层高于文件预览渲染器的固定高层', async () => {
    const page = await open('macos', { modal: 'open' });
    /*
     * **等的是「入场动效走完」，不是「此刻没有 transform」。** antd 的 zoom 入场先经过
     * `-appear-prepare` / `-appear-start` 两帧（约 20ms，此时 transform 还是 `none`、
     * 弹窗是原尺寸），之后才挂上 `scale(0.2)` 起步的动画。只判 transform 会在那两帧上
     * 提前放行，随后量到的是缩成 144×80 的弹窗，采样点落到预览层左边去
     *（实测失败样本：弹窗 `[653,414,787,486]`、采样点 x=754、预览层左沿 835）。
     * 所以要等动效类名撤掉、元素上也没有在跑的动画，再在同一帧里取样。
     */
    const snapshot = await page.waitForFunction(() => {
      const dialog = document.querySelector<HTMLElement>('.ant-modal');
      const preview = document.querySelector<HTMLElement>('[data-preview-sdk-layer]');
      const motionSettled =
        dialog !== null &&
        !/-(appear|enter|leave)/u.test(dialog.className) &&
        dialog.getAnimations().length === 0;
      if (
        dialog === null ||
        preview === null ||
        !motionSettled ||
        getComputedStyle(dialog).transform !== 'none'
      ) {
        return false;
      }
      const bounds = dialog.getBoundingClientRect();
      const previewBounds = preview.getBoundingClientRect();
      const overlap = {
        left: Math.max(bounds.left, previewBounds.left),
        right: Math.min(bounds.right, previewBounds.right),
        top: Math.max(bounds.top, previewBounds.top),
        bottom: Math.min(bounds.bottom, previewBounds.bottom),
      };
      const sampleX = (overlap.left + overlap.right) / 2;
      const sampleY = (overlap.top + overlap.bottom) / 2;
      const hit = document.elementFromPoint(sampleX, sampleY);
      return {
        motionSettled,
        layersOverlap: overlap.left < overlap.right && overlap.top < overlap.bottom,
        previewCoversPoint:
          sampleX >= previewBounds.left &&
          sampleX <= previewBounds.right &&
          sampleY >= previewBounds.top &&
          sampleY <= previewBounds.bottom,
        modalOwnsPoint: hit === dialog || dialog.contains(hit),
        previewOwnsPoint: hit === preview || preview.contains(hit),
      };
    });
    const result = await snapshot.jsonValue();
    await snapshot.dispose();

    expect(result).toEqual({
      motionSettled: true,
      layersOverlap: true,
      previewCoversPoint: true,
      modalOwnsPoint: true,
      previewOwnsPoint: false,
    });
    if (process.env.CAPTURE_MODAL_LAYER === '1') {
      await page.screenshot({
        path: path.resolve(
          root,
          '../../openspec/changes/topos-desktop-shell-layout/assets/shell-layout-implemented-v23-preview-modal-layer.png',
        ),
      });
    }
    await page.close();
  });

  it.each(['macos', 'windows'] as const)(
    '%s 所有可见按钮聚焦时都不绘制外扩轮廓',
    async (platform) => {
      const page = await open(platform);
      const buttons = page.locator('button:visible');

      for (const button of await buttons.all()) {
        await button.focus();
        const focusStyle = await button.evaluate((control) => {
          const style = getComputedStyle(control);
          return {
            outlineStyle: style.outlineStyle,
            outlineWidth: style.outlineWidth,
          };
        });
        expect(focusStyle).toEqual({ outlineStyle: 'none', outlineWidth: '0px' });
      }
      await page.close();
    },
  );

  it('Windows 左置全局入口、右置窗控，文件预览贴在最右轨', async () => {
    const page = await open('windows');
    const titlebar = requireValue(
      await page.locator('[data-shell-titlebar]').boundingBox(),
      '标题栏',
    );
    const tools = requireValue(
      await page.locator('[data-shell-titlebar-tools]').boundingBox(),
      '标题栏工具组',
    );
    const firstTool = requireValue(
      await page.locator('[data-shell-titlebar-tools] button').first().boundingBox(),
      '首个标题栏工具',
    );
    const controls = page.locator('[data-native-window-controls]');
    const controlsBox = requireValue(
      await page.locator('[data-window-controls]').boundingBox(),
      '窗口控制组',
    );
    const preview = requireValue(
      await page.locator('[data-preview-column]').boundingBox(),
      '文件预览栏',
    );
    const workbar = requireValue(await page.locator('[data-workbar]').boundingBox(), '任务工作栏');
    const previewHeader = requireValue(
      await page.locator('[data-inspector-header]').boundingBox(),
      '文件预览标题栏',
    );
    const brand = requireValue(
      await page.locator('[data-brand-lockup]').boundingBox(),
      '侧栏品牌区',
    );

    expect(titlebar.height).toBe(36);
    expect(firstTool.height).toBe(34);
    expect(controlsBox.height).toBe(30);
    expect(tools.x).toBeLessThanOrEqual(12);
    expect(await controls.isVisible()).toBe(true);
    const titlebarBottom = titlebar.y + titlebar.height;
    const titlebarCenter = titlebar.y + titlebar.height / 2;
    expect(firstTool.y).toBeGreaterThanOrEqual(titlebar.y);
    expect(firstTool.y + firstTool.height).toBeLessThanOrEqual(titlebarBottom);
    expect(controlsBox.y).toBeGreaterThanOrEqual(titlebar.y);
    expect(controlsBox.y + controlsBox.height).toBeLessThanOrEqual(titlebarBottom);
    expect(Math.abs(firstTool.y + firstTool.height / 2 - titlebarCenter)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(controlsBox.y + controlsBox.height / 2 - titlebarCenter)).toBeLessThanOrEqual(
      0.5,
    );
    expect(workbar.y).toBeGreaterThanOrEqual(titlebarBottom);
    expect(previewHeader.y).toBe(workbar.y);
    expect(preview.y).toBe(workbar.y);
    expect(brand.y - titlebarBottom).toBe(16);
    expect(Math.abs(preview.x + preview.width - 1440)).toBeLessThanOrEqual(1);
    await page.close();
  });

  it('Windows 标题栏空白区域保持可拖拽命中', async () => {
    const page = await open('windows');
    const hit = await page.evaluate(() => {
      const titlebar = document.querySelector<HTMLElement>('[data-shell-titlebar]');
      const bounds = titlebar?.getBoundingClientRect();
      if (titlebar === null || titlebar === undefined || bounds === undefined) {
        return false;
      }
      const target = document.elementFromPoint(
        bounds.x + bounds.width / 2,
        bounds.y + bounds.height / 2,
      );
      return target === titlebar || titlebar.contains(target);
    });

    expect(hit).toBe(true);
    await page.close();
  });

  it.each(['macos', 'windows'] as const)('%s 主按钮以内部反馈标明键盘焦点', async (platform) => {
    const page = await open(platform);
    const button = page.locator('[data-primary-focus-sample]');
    const restingShadow = await button.evaluate((control) => getComputedStyle(control).boxShadow);

    await button.focus();

    const focusedShadow = await button.evaluate((control) => getComputedStyle(control).boxShadow);
    expect(focusedShadow).not.toBe(restingShadow);
    expect(focusedShadow).not.toBe('none');
    await page.close();
  });

  it('侧栏关闭后不保留窄轨，任务标题随主内容移到窗口左侧', async () => {
    const page = await open('windows', { sidebar: 'collapsed' });
    const sider = await page.locator('.ant-layout-sider').boundingBox();
    const main = await page.locator('main').boundingBox();
    const workbar = await page.locator('[data-workbar]').boundingBox();

    expect(sider?.width).toBe(0);
    expect(main?.x).toBe(0);
    expect(workbar?.x).toBe((main?.x ?? 0) + 1);
    await page.close();
  });

  it.each(['macos', 'windows'] as const)(
    '%s 暗色紧凑窗口让文件预览覆盖工作区且不横向溢出',
    async (platform) => {
      const page = await open(platform, { theme: 'dark', width: 760, height: 720 });
      const workArea = await page.locator('[data-work-area]').boundingBox();
      const preview = await page.locator('[data-preview-column]').boundingBox();

      expect(await page.locator('[data-shell]').getAttribute('data-scheme')).toBe('dark');
      expect(preview?.x).toBe(workArea?.x);
      expect(preview?.width).toBe(workArea?.width);
      expect(Math.abs((preview?.x ?? 0) + (preview?.width ?? 0) - 760)).toBeLessThanOrEqual(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(760);
      await page.close();
    },
  );
});
