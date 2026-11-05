/**
 * **「工作区 · 任务」那一行：离上面多远、滚起来之后还在不在、以及它画不画自己的底。**
 *
 * 四条都只有真引擎答得出：留白是两笔外边距叠出来的，"滚起来之后还在不在"要真的滚，
 * "任务行有没有从字底下穿出来"是一次命中测试——jsdom 没有布局，三样都不算。
 *
 * ## 这里原本钉着 `position: sticky`，现在不钉了
 *
 * 上一版把这一行做成滚动区里的吸顶节头，于是有两条附带的判据：一条量它与滚动区顶沿
 * 的距离（吸住了没有），一条量它的底是不是不透明（否则滚上来的任务行从字底下透出来）。
 * 那两条**随设计一起作废**：
 *
 *  - 吸顶那条当初的存在理由是「祖先链上任意一个 `transform` / `filter` / `contain`
 *    都会悄悄换掉 sticky 的包含块，而 CSS 不报任何错」。**这一行已经不在滚动区里了**，
 *    它根本不参与 sticky，那个静默失效的口子不复存在——没有东西可钉。
 *  - 不透明那条是**间接判据**：它想说的其实是"任务行不许盖住这一行"，却只量了底色。
 *    而那块不透明的底正是用户报的第二个毛病——壁纸档下侧栏整片透着壁纸，唯独这一行
 *    是一块灰。
 *
 * 换上来的两条**收紧了**，不是放宽：
 *
 *  1. 直接量**真正要的那件事**——滚到底之后，这一行所在的那块地方仍然只有它自己
 *     （命中测试）。旧判据放得过去的情况它放不过去：底色不透明但层叠顺序反了、
 *     或者行真的压上来了，旧判据一样全绿。
 *  2. 这一行**不画自己的底**，普通档与壁纸档都不画。旧判据在这里要的是反面。
 *
 * 加上「滚动时它在屏幕上一格不动」，三条合起来仍然把用户要的那件事钉死：
 * 它任何时候都在视野里，它不自带一块与周围不同的底，任务行盖不到它。
 *
 * **不写死像素**：留白那条拿它与侧栏自己的列间距对比（同一档才算收拢），
 * 不动那条拿滚动前后自己比。数会变，这些关系不变。
 *
 * 跑法：`pnpm --filter @topos/app test:browser`。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';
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
    resolve: { alias: { '@': path.join(root, 'src') } },
    server: { host: '127.0.0.1', port: 0 },
    logLevel: 'error',
  });
  await server.listen();
  baseUrl = server.resolvedUrls?.local[0] ?? '';
  browser = await chromium.launch();
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

/** 开一页并等到任务列表真的长出来（用例要滚动，列表不够长就没得滚）。 */
async function openSidebar(hasTouch = false): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 620 }, hasTouch });
  await page.goto(`${baseUrl}test/first-paint-preview.html?delay=0&sessions=24`);
  await page.waitForSelector('[data-task-section-toggle]');
  await page.waitForFunction(
    () => {
      const scroll = document.querySelector('[data-sidebar-scroll]');
      return scroll !== null && scroll.scrollHeight - scroll.clientHeight > 40;
    },
    undefined,
    { timeout: 20_000, polling: 'raf' },
  );
  return page;
}

it('节头与上方导航之间只剩一笔间距，和侧栏自己那一档一样宽', async () => {
  const page = await openSidebar();
  try {
    const measured = await page.evaluate(() => {
      const sider = document.querySelector('[data-sidebar]') as HTMLElement;
      /*
       * **两种导航项都要取**：内置那几项挂 `data-nav`，插件那几项挂 `data-nav-route`。
       * 只取后者时，插件导航还没灌回的那一刻集合是空的，`navs[len-1]` 成了 `undefined`，
       * 于是这条用例抛 `TypeError` 而不是给出一句看得懂的失败——真红会被误读成负载假红。
       */
      const navs = [
        ...document.querySelectorAll('[data-sidebar] [data-nav], [data-sidebar] [data-nav-route]'),
      ];
      const last = navs.at(-1);
      const head = document
        .querySelector('[data-task-section-toggle]')
        ?.closest('[data-task-section-head]');
      if (!(last instanceof HTMLElement) || !(head instanceof HTMLElement)) {
        throw new Error(
          `量不到：导航项 ${String(navs.length)} 个，节头 ${head === null ? '缺席' : '在场'}`,
        );
      }
      const headStyle = getComputedStyle(head);
      const textTop = head.getBoundingClientRect().top + Number.parseFloat(headStyle.paddingTop);
      return {
        whitespace: textTop - last.getBoundingClientRect().bottom,
        siderGap: Number.parseFloat(getComputedStyle(sider).rowGap),
      };
    });
    expect(measured.whitespace).toBeCloseTo(measured.siderGap, 0);
  } finally {
    await page.close();
  }
}, 60_000);

/** 用户原话「另外没有固定住」——他要的就是这一条。 */
it('任务列表滚下去之后，节头在屏幕上一格没动', async () => {
  const page = await openSidebar();
  try {
    const moved = await page.evaluate(() => {
      const scroll = document.querySelector('[data-sidebar-scroll]') as HTMLElement;
      const head = document.querySelector('[data-task-section-head]') as HTMLElement;
      const before = head.getBoundingClientRect();
      scroll.scrollTop = scroll.scrollHeight - scroll.clientHeight;
      const after = head.getBoundingClientRect();
      return {
        scrolled: scroll.scrollTop,
        top: after.top - before.top,
        bottom: after.bottom - before.bottom,
      };
    });
    expect(moved.scrolled).toBeGreaterThan(0);
    expect(moved.top).toBeCloseTo(0, 0);
    expect(moved.bottom).toBeCloseTo(0, 0);
  } finally {
    await page.close();
  }
}, 60_000);

/**
 * **滚上来的任务行盖不到这一行。**
 *
 * 量的是命中测试，不是底色：底色只是上一版拿来挡住行的手段，而要守的事情是
 * "这块地方仍然只有它自己"。左中右三点各打一次——只打正中的话，一条只盖住半边的行
 * 会溜过去。
 */
it('滚到底之后，节头那块地方仍然只有它自己', async () => {
  const page = await openSidebar();
  try {
    const foreign = await page.evaluate(() => {
      const scroll = document.querySelector('[data-sidebar-scroll]') as HTMLElement;
      const head = document.querySelector('[data-task-section-head]') as HTMLElement;
      scroll.scrollTop = scroll.scrollHeight - scroll.clientHeight;
      const box = head.getBoundingClientRect();
      const y = box.top + box.height / 2;
      return [0.1, 0.5, 0.9]
        .map((ratio) => document.elementFromPoint(box.left + box.width * ratio, y))
        .filter((hit) => hit === null || !head.contains(hit)).length;
    });
    expect(foreign).toBe(0);
  } finally {
    await page.close();
  }
}, 60_000);

/**
 * **这一行不画自己的底。**
 *
 * 壁纸档下侧栏刷的是半透明的 `--surface-veil`，整片透着壁纸；这一行自己再刷一层
 * 就是用户截图里那块灰。普通档也一并钉住——那一档侧栏刷的正是这一行此前取的那格
 * 颜色，所以"不画"与"画上去"在屏幕上逐字节相同，没有任何理由留着它。
 */
it('节头不画自己的底，普通档与壁纸档都不画', async () => {
  const page = await openSidebar();
  try {
    const alphas = await page.evaluate(() => {
      const head = document.querySelector('[data-task-section-head]') as HTMLElement;
      const alphaOf = (): number => {
        const color = getComputedStyle(head).backgroundColor;
        const parts = /rgba?\(([^)]+)\)/.exec(color)?.[1]?.split(',') ?? [];
        return parts.length < 4 ? 1 : Number.parseFloat(parts[3] ?? '1');
      };
      delete document.documentElement.dataset.bgImage;
      const plain = alphaOf();
      document.documentElement.dataset.bgImage = 'on';
      return { plain, wallpaper: alphaOf() };
    });
    expect(alphas.plain).toBe(0);
    expect(alphas.wallpaper).toBe(0);
  } finally {
    await page.close();
  }
}, 60_000);

/**
 * **页脚不是 Ant Button 自己的一套尺寸。**
 *
 * 用户看到文件页切换后设置入口错位；真实 Tauri 窗口排除了路由改变侧栏高度，
 * 剩下的缺口是这枚按钮没有复用侧栏导航几何。这里同时守两层：展开态左右边线与一级
 * 导航一致；换到另一路由后，页脚的屏幕位置和命中尺寸逐项不变。
 */
it('设置入口复用导航几何，跨路由保持原位', async () => {
  const page = await openSidebar();
  try {
    const measure = async () =>
      page.evaluate(() => {
        const navItem = document.querySelector('[data-sidebar] [data-nav="catalog"]');
        const settings = document.querySelector('[data-open-settings]');
        if (!(navItem instanceof HTMLElement) || !(settings instanceof HTMLElement)) {
          throw new Error('量不到侧栏导航或设置入口');
        }
        const navBox = navItem.getBoundingClientRect();
        const settingsBox = settings.getBoundingClientRect();
        return {
          nav: { left: navBox.left, right: navBox.right, height: navBox.height },
          settings: {
            left: settingsBox.left,
            right: settingsBox.right,
            top: settingsBox.top,
            bottom: settingsBox.bottom,
            height: settingsBox.height,
          },
        };
      });

    const before = await measure();
    expect(before.settings.left).toBeCloseTo(before.nav.left, 0);
    expect(before.settings.right).toBeCloseTo(before.nav.right, 0);
    expect(before.settings.height).toBeCloseTo(before.nav.height, 0);

    await page.click('[data-nav="catalog"]');
    const after = await measure();
    expect(after.settings).toEqual(before.settings);
  } finally {
    await page.close();
  }
}, 60_000);

it('大字号下计数与新建、筛选操作各自可见且互不重叠', async () => {
  const page = await openSidebar();
  try {
    await page.evaluate(() => document.documentElement.style.setProperty('--type-size', '22px'));
    const geometry = await page.evaluate(() => {
      const toggle = document.querySelector('[data-task-section-toggle]') as HTMLElement;
      const label = toggle.querySelector('[data-task-counts]') as HTMLElement;
      const head = toggle.parentElement as HTMLElement;
      const actions = [...head.querySelectorAll('button')].filter((button) => button !== toggle);
      const text = label.getBoundingClientRect();
      const trigger = toggle.getBoundingClientRect();
      return {
        labelInside: text.right <= trigger.right + 1,
        textFits: label.scrollWidth <= label.clientWidth + 1,
        actionsSeparate: actions.every(
          (button) => button.getBoundingClientRect().left >= trigger.right - 1,
        ),
      };
    });
    expect(geometry).toEqual({ labelInside: true, textFits: true, actionsSeparate: true });
  } finally {
    await page.close();
  }
});

for (const hasTouch of [false, true]) {
  it(`侧栏操作在${hasTouch ? '触摸' : '鼠标'}输入下保留完整命中区域`, async () => {
    const page = await openSidebar(hasTouch);
    try {
      const geometry = await page.evaluate(() => {
        const action = document.querySelector('[data-session-filter-toggle]') as HTMLElement;
        const box = action.getBoundingClientRect();
        return {
          width: box.width,
          height: box.height,
          reachable: [0.1, 0.9].every((ratio) => {
            const hit = document.elementFromPoint(
              box.left + box.width * ratio,
              box.top + box.height / 2,
            );
            return hit !== null && action.contains(hit);
          }),
        };
      });
      expect(geometry.width).toBeGreaterThanOrEqual(hasTouch ? 44 : 32);
      expect(geometry.height).toBeGreaterThanOrEqual(hasTouch ? 44 : 32);
      expect(geometry.reachable).toBe(true);
      const task = await page.locator('[data-session]').first();
      const taskGeometry = await task.evaluate((element) => {
        const box = element.getBoundingClientRect();
        return {
          height: box.height,
          reachable: [0.1, 0.9].every((ratio) => {
            const hit = document.elementFromPoint(
              box.left + box.width / 2,
              box.top + box.height * ratio,
            );
            return hit !== null && element.contains(hit);
          }),
        };
      });
      expect(taskGeometry.height).toBeGreaterThanOrEqual(hasTouch ? 44 : 32);
      expect(taskGeometry.reachable).toBe(true);
    } finally {
      await page.close();
    }
  });
}
