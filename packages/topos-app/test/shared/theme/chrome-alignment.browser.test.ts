/**
 * **四件只有真引擎说得清的事**：层叠、对齐、分栏，以及一个从未上过屏的选择器。
 *
 * 这几条全部由用户从截图上报，而这一轮已经有五次「描述对、根因错」——所以这份用例
 * 不读源码猜，它把整壳验收台（`app.html`，跑的是真的 `App`）拉起来，用
 * `getBoundingClientRect` 与 `getComputedStyle` 量。jsdom 给不出其中任何一个数：
 * 那里没有布局、没有层叠、没有 antd 运行时注入的样式表。
 *
 *  1. **图片灯箱工具条上的提示条被自己的浮层压住。** 用户说的是「被工具栏压住」，
 *     实测不是：`.ant-tooltip` 挂在 `document.body` 上、z-index 1070，而灯箱浮层
 *     也挂在 body 上、z-index 1200 且底色 0.94 不透明——提示条整条画在那层黑底
 *     **下面**。判据因此是"画在浮层之上"，不是"不被工具条盖住"。
 *  2. **产物卡右侧那枚图标偏上 5.5 像素。** 它是绝对定位在卡片上、靠自己的高度
 *     在"标题带"里居中的，而它的高度赢不过 `:root .ant-btn-sm`——声明 36px、
 *     实得 28px。判据是两个中线的差。
 *  3. **开了侧边预览，输入坞仍是整窗宽。** 坞是 `position: absolute`，而它所在的
 *     对话列是 `static`，于是定位锚点落在整块工作区上，横穿到预览列底下。
 *  4. **两个气泡没有描边与投影。** antd 6 的气泡里没有 `.ant-popover-inner` 这个
 *     节点（真实节点叫 `-container`），而本仓的浮层档选择器写的正是前者——
 *     一条从未匹配过任何东西的规则。
 *
 *
 * **一个色值字面量都不写**：第 4 条拿同一档里已经对的那个（模型面板）当基准逐格比对，
 * 断言的是"两者相同"，而不是"等于某个颜色"。
 *
 * 跑法：`pnpm --filter @topos/app test:browser`。
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { TEST_ALIAS } from '@/../vitest.alias.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

let server: ViteDevServer;
let browser: Browser;
let baseUrl: string;

beforeAll(async () => {
  /*
   * **不用包自己的 `vite.config.ts`**：那一份挂着把 sidecar 编出来的宿主插件，
   * 这一页一个宿主方法都不调。别名表则取用例那一张（`vitest.alias.ts`），
   * 工作区内的包因此从 `src` 读而不是从 `dist` 读——理由写在那份文件里。
   */
  server = await createServer({
    root,
    configFile: false,
    plugins: [react()],
    resolve: { alias: { ...TEST_ALIAS } },
    /*
     * 插件浮层的界面跑在 sandbox iframe 里（不透明来源），它取模块脚本要放开跨源；
     * 与 `composer-popover.browser.test.ts` 同一条理由。
     */
    server: { host: '127.0.0.1', port: 0, cors: { origin: '*' } },
    /*
     * **依赖按开发态预构建，不按 `test`。** vitest 把 `NODE_ENV` 设成 `test`，Vite 照着它
     * 预构建依赖，`@rc-component/util` 的 `useId` 于是对每个实例都返回同一个 `test-id`；
     * 浮层的 Esc 栈按这个 id 去重，常驻的插件浮层（`forceRender`）一挂上，后开的气泡就再也
     * 进不了栈、按 Esc 收不起来——真机上不存在这回事。缓存目录单开，免得与别的浏览器用例
     * 那份 `test` 态预构建来回覆盖。
     */
    cacheDir: path.join(root, 'node_modules/.vite-chrome-alignment'),
    optimizeDeps: { esbuildOptions: { define: { 'process.env.NODE_ENV': '"development"' } } },
  });
  await server.listen();
  baseUrl = server.resolvedUrls?.local[0] ?? '';
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

/** 整壳验收台。等到输入坞出现为止——那是"这一页真的装配完了"的第一个可见事实。 */
async function openShell(query = ''): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(20_000);
  await page.goto(`${baseUrl}app.html${query}`);
  await page.locator('[data-composer-dock]').waitFor();
  return page;
}

interface Frame {
  readonly left: number;
  readonly right: number;
  readonly width: number;
  readonly centreY: number;
}

async function frameOf(page: Page, selector: string): Promise<Frame> {
  return page.$eval(selector, (el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, width: r.width, centreY: r.top + r.height / 2 };
  });
}

/** 一格表面：边、影、圆角、底。**只用来两两比较，不与任何字面量比。** */
async function surfaceOf(page: Page, selector: string) {
  return page.$eval(selector, (el) => {
    const s = getComputedStyle(el);
    return {
      borderWidth: s.borderTopWidth,
      borderStyle: s.borderTopStyle,
      borderColor: s.borderTopColor,
      shadow: s.boxShadow,
      background: s.backgroundColor,
    };
  });
}

/**
 * 页面上此刻真露着的气泡：没有 `-hidden`，且计算样式不是 `display: none`。等到恰好一张
 * 露出来，给它打上 `data-shown-now`（其余的摘掉），之后的选择器只量这一张。
 */
async function markShownPopover(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const visible = [...document.querySelectorAll('.ant-popover')].filter(
      (el) =>
        !el.classList.contains('ant-popover-hidden') && getComputedStyle(el).display !== 'none',
    );
    for (const el of document.querySelectorAll('.ant-popover')) {
      el.toggleAttribute('data-shown-now', visible.includes(el));
    }
    return visible.length === 1;
  });
}

async function waitNoPopoverShown(page: Page): Promise<void> {
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.ant-popover')].every(
      (el) =>
        el.classList.contains('ant-popover-hidden') || getComputedStyle(el).display === 'none',
    ),
  );
}

describe('浮层与分栏的几何', () => {
  /*
   * ── 一、图片灯箱里的提示条画在浮层之上 ───────────────────────────────
   *
   * 「之上」有两种成立方式，两种都收：提示条挂进了浮层自己这棵树（那时它与浮层
   * 同一个层叠上下文，画在浮层的底色之后），或者它自己那一层的 z-index 高过浮层。
   * 只认其中一种会把另一种正确的实现判红。
   */
  it('图片灯箱工具条上的提示条画在浮层之上，不被浮层的底色压住', async () => {
    const page = await openShell();
    const tile = page.locator('[data-image-tile]').first();
    await tile.waitFor();
    await tile.scrollIntoViewIfNeeded();
    await page.locator('[data-image-tile-open]').first().click();
    await page.locator('[data-image-lightbox-toolbar]').waitFor();

    const zoom = page.locator('[data-image-lightbox-action="zoom-in"]');
    const rect = await zoom.boundingBox();
    expect(rect).not.toBeNull();
    /*
     * **用真鼠标驱动**：CDP 的 `CSS.forcePseudoState` 强制 hover 之后
     * `getComputedStyle` 读回来仍是旧值，而提示条本来就是靠真事件召出来的。
     */
    await page.mouse.move(
      (rect?.x ?? 0) + (rect?.width ?? 0) / 2,
      (rect?.y ?? 0) + (rect?.height ?? 0) / 2,
    );
    await page.locator('.ant-tooltip').waitFor();

    const order = await page.evaluate(() => {
      const tip = document.querySelector('.ant-tooltip');
      const overlay = document.querySelector('[data-image-lightbox]');
      if (tip === null || overlay === null) {
        return 'missing';
      }
      if (overlay.contains(tip)) {
        return 'above';
      }
      const layerOf = (node: Element): number => {
        const raw = getComputedStyle(node).zIndex;
        return raw === 'auto' ? 0 : Number(raw);
      };
      return layerOf(tip) > layerOf(overlay) ? 'above' : 'below';
    });
    expect(order).toBe('above');
    await page.close();
  }, 180_000);

  it('Windows 图片放大期间窗口按钮不截获预览关闭点击，退出后恢复', async () => {
    const page = await openShell();
    await page.evaluate(() => {
      const control = document.createElement('button');
      control.dataset.nativeWindowControls = 'true';
      control.style.cssText =
        'position:fixed;top:10px;right:20px;width:106px;height:30px;z-index:2147483647';
      control.onclick = () => {
        document.body.dataset.windowCloseClicks = '1';
      };
      document.body.append(control);
    });
    const tile = page.locator('[data-image-tile]').first();
    await tile.waitFor();
    await tile.scrollIntoViewIfNeeded();
    await page.locator('[data-image-tile-open]').first().click();
    await page.locator('[data-image-lightbox-close]').waitFor();
    const close = await page.locator('[data-image-lightbox-close]').boundingBox();
    expect(close).not.toBeNull();
    await page.mouse.click(
      (close?.x ?? 0) + (close?.width ?? 0) / 2,
      (close?.y ?? 0) + (close?.height ?? 0) / 2,
    );
    await page.locator('[data-image-lightbox]').waitFor({ state: 'detached', timeout: 3_000 });
    expect(await page.locator('body').getAttribute('data-window-close-clicks')).toBeNull();
    expect(await page.locator('[data-native-window-controls]').isVisible()).toBe(true);
    await page.close();
  }, 180_000);

  it('Windows 右侧工作区位于标题栏下方，不隐藏窗口按钮', async () => {
    const page = await openShell();
    await page.locator('[data-inspector-toggle]').click();
    await page.locator('[data-preview-column]').waitFor();
    await page.evaluate(() => {
      const controls = document.createElement('button');
      controls.dataset.nativeWindowControls = 'true';
      controls.style.cssText =
        'position:fixed;top:10px;right:20px;width:106px;height:30px;z-index:2147483647';
      controls.onclick = () => {
        document.body.dataset.windowCloseClicks = '1';
      };
      document.body.append(controls);
    });

    expect(await page.locator('[data-native-window-controls]').isVisible()).toBe(true);
    await page.locator('[data-inspector-close]').click();
    await page.locator('[data-preview-column]').waitFor({ state: 'detached', timeout: 3_000 });
    expect(await page.locator('body').getAttribute('data-window-close-clicks')).toBeNull();
    expect(await page.locator('[data-native-window-controls]').isVisible()).toBe(true);
    await page.close();
  }, 180_000);

  it('启用背景图后右侧工作区不再绘制第二层背景', async () => {
    const page = await openShell();
    await page.locator('[data-inspector-toggle]').click();
    await page.locator('[data-preview-column]').waitFor();

    const defaultSurfaces = await page.evaluate(() => {
      const column = document.querySelector('[data-preview-column]');
      const main = document.querySelector('[data-main]');
      if (column === null || main === null) {
        return null;
      }
      return {
        column: getComputedStyle(column).backgroundColor,
        main: getComputedStyle(main).backgroundColor,
      };
    });
    expect(defaultSurfaces?.column).toBe('rgba(0, 0, 0, 0)');
    expect(defaultSurfaces?.main).not.toBe('rgba(0, 0, 0, 0)');

    await page.evaluate(() => {
      document.documentElement.dataset.bgImage = 'on';
    });
    await page.setViewportSize({ width: 720, height: 680 });
    await page.locator('[data-preview-column]').waitFor({ state: 'detached' });
    await page.locator('[data-inspector-toggle]').click();
    await page.locator('[data-preview-column]').waitFor();

    const backgrounds = await page.evaluate(() => {
      const column = document.querySelector('[data-preview-column]');
      const header = document.querySelector('[data-inspector-header]');
      if (column === null || header === null) {
        return null;
      }
      return {
        column: getComputedStyle(column).backgroundColor,
        header: getComputedStyle(header).backgroundColor,
      };
    });
    expect(backgrounds).toEqual({
      column: 'rgba(0, 0, 0, 0)',
      header: 'rgba(0, 0, 0, 0)',
    });
    await page.close();
  }, 180_000);

  it('图片主题下动态本地浏览器及其加载状态沿用透明内容面', async () => {
    const page = await browser.newPage({ viewport: { width: 720, height: 680 } });
    page.setDefaultTimeout(20_000);
    await page.goto(`${baseUrl}test/inspector-surface.html`);
    await page.locator('[data-page-preview]').waitFor();
    await page.locator('[data-page-state-probe]').waitFor();

    const defaultBackground = await page
      .locator('[data-page-preview]')
      .evaluate((node) => getComputedStyle(node).backgroundColor);
    expect(defaultBackground).not.toBe('rgba(0, 0, 0, 0)');
    await page.evaluate(() => {
      document.documentElement.dataset.bgImage = 'on';
    });

    const backgrounds = await page.evaluate(() => {
      const pane = document.querySelector('[data-page-preview]');
      const state = document.querySelector('[data-page-state-probe]');
      if (pane === null || state === null) {
        return null;
      }
      return {
        pane: getComputedStyle(pane).backgroundColor,
        state: getComputedStyle(state).backgroundColor,
      };
    });
    expect(backgrounds).toEqual({
      pane: 'rgba(0, 0, 0, 0)',
      state: 'rgba(0, 0, 0, 0)',
    });
    await page.close();
  }, 180_000);

  it('窄屏长文件名及减少动态效果下仍可用 Esc 关闭图片', async () => {
    const page = await openShell();
    await page.setViewportSize({ width: 720, height: 680 });
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await page.evaluate(() => {
      document.documentElement.dataset.scheme = 'dark';
    });
    const tile = page.locator('[data-image-tile]').first();
    await tile.waitFor();
    await tile.scrollIntoViewIfNeeded();
    await page.locator('[data-image-tile-open]').first().click();
    const dialog = page.locator('[data-image-lightbox]');
    await dialog.waitFor();
    await page
      .locator('[data-image-lightbox-facts] span')
      .first()
      .evaluate((element) => {
        element.textContent = '很长的图片文件名称'.repeat(30);
      });
    const name = await page.locator('[data-image-lightbox-facts] span').first().boundingBox();
    const count = await page.locator('[data-image-lightbox-origin]').boundingBox();
    const close = page.locator('[data-image-lightbox-close]');
    expect(name).not.toBeNull();
    expect(count).not.toBeNull();
    expect((name?.x ?? 0) + (name?.width ?? 0)).toBeLessThanOrEqual(count?.x ?? 0);
    expect(await close.isVisible()).toBe(true);
    expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(
      true,
    );
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached', timeout: 3_000 });
    await page.close();
  }, 180_000);

  /*
   * ── 二、产物卡右侧那枚图标与标题行同一条中线 ──────────────────────────
   *
   * 判的是**中线之差**而不是某个位置：卡片的标题带高度由字号与内边距共同决定，
   * 钉住一个绝对坐标等于把字号一起冻住。1 像素的容差留给亚像素取整。
   */
  it('产物卡右侧那枚图标与标题行在同一条中线上', async () => {
    const page = await openShell();
    await page.locator('[data-inline-file-zoom]').first().waitFor();
    const row = await frameOf(page, '[data-inline-file-row]');
    const side = await frameOf(page, '[data-inline-file-zoom]');
    const icon = await frameOf(page, '[data-artifact-file-icon]');
    const copy = await frameOf(page, '[data-artifact-file-copy]');
    const actions = await frameOf(page, '[data-inline-file-actions]');
    expect(Math.abs(side.centreY - row.centreY)).toBeLessThanOrEqual(1);
    expect(Math.abs(icon.centreY - copy.centreY)).toBeLessThanOrEqual(1);
    expect(Math.abs(actions.centreY - copy.centreY)).toBeLessThanOrEqual(1);
    await page.close();
  }, 180_000);

  it('文件条目在宽容器并排、窄容器单列，长名称不侵占动作区', async () => {
    const page = await openShell();
    const files = page.locator('[data-artifact-files]');
    await files.waitFor();
    const cards = files.locator('[data-inline-file]');
    const wideFirst = await cards.nth(0).boundingBox();
    const wideSecond = await cards.nth(1).boundingBox();
    expect(wideFirst).not.toBeNull();
    expect(wideSecond).not.toBeNull();
    expect(Math.abs((wideFirst?.y ?? 0) - (wideSecond?.y ?? 0))).toBeLessThanOrEqual(1);

    /*
     * Vite 在依赖重新优化后会重载页面。过去先注入 `<style>`、等到单列，再分四次读取
     * 矩形；重载恰好落在两步之间时，注入样式已经消失，后半段量到的是新页面的宽态。
     * 在同一次页面求值里设宽并强制布局，快照对应同一份 document，既不靠 sleep，也不
     * 会把一次重载前后的几何拼在一起。
     */
    const narrow = await files.evaluate((element) => {
      const container = element as HTMLElement;
      container.style.setProperty('width', '620px', 'important');
      const [first, second] = Array.from(
        container.querySelectorAll<HTMLElement>('[data-inline-file]'),
      );
      const copy = container.querySelector<HTMLElement>('[data-artifact-file-copy]');
      const actions = container.querySelector<HTMLElement>('[data-inline-file-actions]');
      if (first === undefined || second === undefined || copy === null || actions === null) {
        return null;
      }
      const rect = (node: HTMLElement) => {
        const value = node.getBoundingClientRect();
        return { x: value.x, y: value.y, width: value.width, height: value.height };
      };
      return { first: rect(first), second: rect(second), copy: rect(copy), actions: rect(actions) };
    });
    expect(narrow).not.toBeNull();
    expect(Math.abs((narrow?.first.x ?? 0) - (narrow?.second.x ?? 0))).toBeLessThanOrEqual(1);
    expect(narrow?.second.y ?? 0).toBeGreaterThan(
      (narrow?.first.y ?? 0) + (narrow?.first.height ?? 0),
    );
    expect((narrow?.copy.x ?? 0) + (narrow?.copy.width ?? 0)).toBeLessThanOrEqual(
      narrow?.actions.x ?? 0,
    );
    await page.close();
  }, 180_000);

  /*
   * ── 三、输入坞只占对话列 ─────────────────────────────────────────────
   *
   * **判据跟着对话列那一轨走，不跟着任何一个像素数走**：预览列的宽度是可拖的
   * （`use-pane-resize.tsx`），写死一个数在拖动的第一帧就错了。所以这里既比"坞与
   * 对话列同宽"，也在**拖过之后再比一次**——后者才分得出"跟手"与"恰好一开始对上"。
   */
  it('开了侧边预览，输入坞只占对话列，而且跟着分隔条走', async () => {
    const page = await openShell();
    await page.locator('[data-artifact-open]').first().click();
    await page.locator('[data-preview-column]').waitFor();
    await page.waitForFunction(
      () => (document.querySelector('[data-preview-column]')?.clientWidth ?? 0) > 100,
    );

    const column = await frameOf(page, '[data-work-area] > div:first-child');
    const dock = await frameOf(page, '[data-composer-dock]');
    const preview = await frameOf(page, '[data-preview-column]');
    expect(Math.abs(dock.width - column.width)).toBeLessThanOrEqual(1);
    expect(dock.right).toBeLessThanOrEqual(preview.left + 1);
    expect(Math.abs(preview.right - 1440)).toBeLessThanOrEqual(1);

    const handle = await page.locator('[data-pane-resize]').boundingBox();
    if (handle !== null) {
      await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
      await page.mouse.down();
      await page.mouse.move(handle.x + handle.width / 2 - 120, handle.y + handle.height / 2, {
        steps: 8,
      });
      await page.mouse.up();
      await page.waitForFunction(
        (before: number) =>
          Math.abs((document.querySelector('[data-work-area] > div')?.clientWidth ?? 0) - before) >
          40,
        column.width,
      );
      const widened = await frameOf(page, '[data-work-area] > div:first-child');
      const moved = await frameOf(page, '[data-composer-dock]');
      expect(Math.abs(moved.width - widened.width)).toBeLessThanOrEqual(1);
    }
    await page.close();
  }, 180_000);

  /*
   * ── 四、两个气泡与模型面板同一档表面 ─────────────────────────────────
   *
   * 基准取模型面板（用户点名"这个是对的"），逐格比对边与影。**不比圆角**：
   * 那一格是 `antd-theme.ts` 里按组件族各自定的（下拉与气泡同为一档，模型面板走
   * `--radius-panel`），属于已归档的取舍，不是这次要治的不一致。
   */
  /*
   * 第一个气泡是**插件的输入框工具条浮层**（`composer-addon` 槽、`popover` 布局）。平台包里
   * 不认任何官方插件，所以这一页挂的是 `?composerAddon=1` 那个合成插件
   * （`gallery/composer-addon-preview.ts`），入口走通用的 `[data-composer-addon-trigger]`。
   */
  it('插件工具条浮层与发送方式两个气泡，边与影跟模型面板同一档', async () => {
    const page = await openShell('?composerAddon=1');
    await page.locator('[data-composer-model]').click();
    await page.locator('[data-model-menu]').waitFor();
    const reference = await surfaceOf(page, '[data-model-menu]');
    await page.locator('[data-composer-model]').click();
    await page.waitForFunction(() => document.querySelector('[data-model-menu]') === null);

    /*
     * **只量此刻露着的那一个。** antd 关掉气泡只是给根节点加一格 `-hidden` 并不卸载，
     * 于是第二轮时页面上有两张面——不筛掉上一张，量到的是一个已经不在屏幕上的东西。
     * 插件浮层更甚：它 `forceRender`，**从没打开过时**根上连 `-hidden` 都没有，只是
     * `display: none`，所以判据是计算样式，不是类名。
     */
    const shown = '.ant-popover[data-shown-now]';
    for (const trigger of ['[data-composer-addon-trigger]', '[data-composer-shortcut]']) {
      await page.locator(trigger).click();
      await markShownPopover(page);
      const surface = await surfaceOf(page, `${shown} .ant-popover-container`);
      expect(surface.borderWidth).toBe(reference.borderWidth);
      expect(surface.borderStyle).toBe(reference.borderStyle);
      expect(surface.borderColor).toBe(reference.borderColor);
      expect(surface.shadow).toBe(reference.shadow);
      expect(surface.background).toBe(reference.background);
      /*
       * antd 自己那三层 `drop-shadow` 挂在气泡的根上。留着它，屏幕上就是两层影
       * 叠在一起——**一个浮层只投一次影**，所以这一格必须被撤掉。
       */
      const rootFilter = await page.$eval(shown, (el) => getComputedStyle(el).filter);
      expect(rootFilter).toBe('none');
      // 焦点在触发钮上按 Esc：气泡收起，焦点留在（回到）触发钮。
      await page.keyboard.press('Escape');
      await waitNoPopoverShown(page);
      expect(await page.$eval(trigger, (el) => el === document.activeElement)).toBe(true);
    }
    await page.close();
  }, 180_000);

  /*
   * 焦点在插件界面（iframe）里时，按键到不了 App 的文档，antd 那一路 Esc 收不到。
   * 收起靠 ui-api 客户端统一转发的 `surface.dismiss`，经这次会话的独占端口到 App。
   */
  it('焦点在插件浮层的界面里按 Esc，浮层收起、焦点回到触发钮', async () => {
    const page = await openShell('?composerAddon=1');
    const trigger = page.locator('[data-composer-addon-trigger]');
    await trigger.locator('[data-addon-progress]').waitFor();
    await trigger.click();
    await markShownPopover(page);
    const action = page
      .frameLocator('[data-composer-popover] iframe')
      .locator('[data-addon-surface-action]');
    await action.focus();
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('IFRAME');
    await page.keyboard.press('Escape');
    await waitNoPopoverShown(page);
    expect(await trigger.evaluate((el) => el === document.activeElement)).toBe(true);
    expect(await trigger.getAttribute('aria-expanded')).toBe('false');
    await page.close();
  }, 180_000);

  /*
   * 界面自己开着一层（照 antd 对话框：`window` 上的监听 + `stopPropagation` 认领）时，
   * 第一下 Esc 只收那一层、浮层不动；第二下才收浮层。
   */
  it('插件界面自己开着一层时，Esc 一次只收最内层', async () => {
    const page = await openShell('?composerAddon=1');
    const trigger = page.locator('[data-composer-addon-trigger]');
    await trigger.locator('[data-addon-progress]').waitFor();
    await trigger.click();
    await markShownPopover(page);
    const frame = page.frameLocator('[data-composer-popover] iframe');
    await frame.locator('[data-addon-surface-action]').click();
    await frame.locator('[data-addon-surface-layer]').waitFor();

    await page.keyboard.press('Escape');
    await frame.locator('[data-addon-surface-layer]').waitFor({ state: 'hidden' });
    // 经同一端口的一次上报作栅栏：它到了，之前若有收起请求也已处理完。
    await frame.locator('[data-addon-surface-ping]').click();
    await trigger.locator('[data-addon-progress="50"]').waitFor();
    expect(await trigger.getAttribute('aria-expanded')).toBe('true');

    await page.keyboard.press('Escape');
    await waitNoPopoverShown(page);
    expect(await trigger.evaluate((el) => el === document.activeElement)).toBe(true);
    await page.close();
  }, 180_000);
});
