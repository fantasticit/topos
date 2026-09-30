import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { TEST_ALIAS } from '@/../vitest.alias.js';

/**
 * **页签那一带的节奏，在真浏览器里量。**
 *
 * 三份 `tab-body-rhythm` 守卫（本包 `test/package/`、`@topos/plugin-automation` 与
 * `@topos/plugin-team` 各一份）只扫 CSS 文本：它们看得见「谁写了 `.ant-tabs-nav`
 * 那条 `margin-bottom`」，看不见「屏幕上这一列的每一跳一样高吗」。同一个缺陷
 * 因此三次从它们底下走过去——用户连着三轮说「改了没好」。
 *
 * 这一份量的是**渲染结果**：起一个自己的 Vite server 挂一张夹具页
 * （`test/tab-body-rhythm.fixture.tsx`），不连后台服务。
 *
 * ## 量哪一条线
 *
 * 「首行文字」取**第一个非空文本节点的 `Range` 矩形顶**，不取它父元素的盒顶，也不取
 * 墨迹顶：
 *
 *  - 父元素盒顶漏掉了行高的半 leading 与元素自己的内边距——上一轮就是这么量的，
 *    得出「七处都是 16px」的假结论；
 *  - 墨迹顶（canvas 的 `actualBoundingBoxAscent`）随**这一屏恰好写着哪几个字**变，
 *    「Agent」与「本工作区」的墨迹顶天生不同，拿它做相等判定会长期误红。
 *
 * `Range` 矩形顶是那一行内联盒的顶，只由字体度量与行高决定，是这三者里唯一
 * 既跟着文字走、又可重复的量。
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** 「第一行文字紧贴着这一段的顶」允许的余量：亚像素取整 + 半 leading 的抖动。 */
const SNUG = 1;
/** 字号与行高各档不同，半 leading 因此差得出零点几像素；两像素以内算同一处。 */
const TOLERANCE = 2;

interface TabRhythm {
  readonly pane: string;
  readonly tab: string;
  /** 正文（`.ant-tabs-content-active`）底下有几个元素子节点。单列栈只许有一个。 */
  readonly columnChildren: number;
  /** 那一列声明的行距。 */
  readonly stackGap: number;
  /** 页签下沿线 → 正文第一段的盒顶。 */
  readonly firstSegment: number;
  /** 列里自己写了纵向 margin 的那几段，各记一条。 */
  readonly strayMargins: readonly string[];
  /** 列里相邻两段之间实际隔了多少：上一段的底沿到下一段的顶沿。 */
  readonly jumps: readonly number[];
  /** 页签下沿线 → 正文里第一行文字。 */
  readonly textTop: number;
  /** 这一档的第一眼就是字（而不是一张卡、一枚芯片、一行记录）。 */
  readonly textLeading: boolean;
}

interface TitleBand {
  readonly fontSize: string;
  readonly fontWeight: string;
  readonly toTabs: number;
  readonly actionInTabBar: boolean;
}

const RHYTHM_PROBE = String.raw`(pane) => {
  const host = document.querySelector('[data-pane="' + pane + '"]');
  const nav = host.querySelector('.ant-tabs-nav');
  const body = host.querySelector('.ant-tabs-content-active');
  const navBottom = nav.getBoundingClientRect().bottom;
  const round = (value) => Math.round(value * 100) / 100;
  /*
   * 正文只有一个元素子节点时，那个就是单列栈；多于一个时**正文自己**就是那一列
   * （那正是"没有栈"的形态，判定交给用例，这里只负责如实量）。
   *
   * **只钻一层是有意的。** 试过"一路钻到分叉那一层"，结果把技能与运行记录两档量坏了
   * ——单孩子的链末端未必是栈，也可能是一张卡片网格。深度再往里的那些由各自的定向
   * 断言守（MCP 那一档就是这么补的）。
   */
  const column = body.children.length === 1 ? body.firstElementChild : body;
  const stray = [...column.children].flatMap((segment) => {
    const style = getComputedStyle(segment);
    const top = Number.parseFloat(style.marginTop);
    const bottom = Number.parseFloat(style.marginBottom);
    return top === 0 && bottom === 0
      ? []
      : [String(segment.className).slice(0, 40) + ' mt=' + style.marginTop + ' mb=' + style.marginBottom];
  });
  const jumps = [...column.children].slice(1).map((segment, at) => {
    const previous = column.children[at].getBoundingClientRect();
    return round(segment.getBoundingClientRect().top - previous.bottom);
  });
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node !== null) {
    if (node.textContent.trim() !== '') {
      const range = document.createRange();
      range.selectNodeContents(node);
      const rect = range.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const lineHeight = Number.parseFloat(getComputedStyle(node.parentElement).lineHeight);
        const firstSegment = column.firstElementChild.getBoundingClientRect().top - navBottom;
        const textTop = rect.top - navBottom;
        return {
          columnChildren: body.children.length,
          stackGap: Number.parseFloat(getComputedStyle(column).rowGap),
          firstSegment: round(firstSegment),
          strayMargins: stray,
          jumps: jumps,
          textTop: round(textTop),
          textLeading: textTop - firstSegment <= (lineHeight - rect.height) / 2 + ${String(SNUG)},
        };
      }
    }
    node = walker.nextNode();
  }
  throw new Error('这一档的正文里一个可见文本节点都没有：' + pane);
}`;

const TITLE_PROBE = String.raw`(() => {
  const read = (titleSelector, paneSelector) => {
    const title = document.querySelector(titleSelector);
    const nav = document.querySelector(paneSelector + ' .ant-tabs-nav');
    const style = getComputedStyle(title);
    const action = document.querySelector(paneSelector + ' [data-pane-action], ' + paneSelector + ' .ant-tabs-extra-content');
    return {
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
      toTabs: Math.round((nav.getBoundingClientRect().top - title.getBoundingClientRect().bottom) * 100) / 100,
      actionInTabBar: action !== null && nav.contains(action),
    };
  };
  return {
    plugins: read('[data-pane="plugins"] [data-testid="workbar-title"]', '[data-pane="plugins"]'),
    agents: read('[data-pane="agents"] [data-testid="workbar-title"]', '[data-pane="agents"]'),
  };
})()`;

/**
 * **页面四周那一圈留白，也在这一张夹具上量。**
 *
 * 用户原话：「智能体页和知识库页的上下左右间距和我的文件页不一致。」三页里
 * 「我的文件」「知识库」「插件」「智能体」共用同一层正文容器
 *（`layout.module.css` 的 `.body`），页边距与滚动范围都出在那一层。
 */
const GUTTER_PROBE = String.raw`(() => {
  const round = (value) => Math.round(value * 100) / 100;
  const read = (pane, payerSelector, titleSelector, leftSelector, rightSelector) => {
    const section = document.querySelector('[data-pane="' + pane + '"]');
    const payer = section.querySelector(payerSelector);
    const style = getComputedStyle(payer);
    const box = section.getBoundingClientRect();
    const title = section.querySelector(titleSelector).getBoundingClientRect();
    const left = section.querySelector(leftSelector).getBoundingClientRect();
    const right = section.querySelector(rightSelector).getBoundingClientRect();
    return {
      pane: pane,
      paddingLeft: style.paddingLeft,
      paddingRight: style.paddingRight,
      paddingTop: style.paddingTop,
      paddingBottom: style.paddingBottom,
      titleLeft: round(title.left - box.left),
      titleTop: round(title.top - box.top),
      spanLeft: round(left.left - box.left),
      spanRight: round(box.right - right.right),
    };
  };
  /*
   * 正文那一块的两沿：有页签的两屏取页签栏（它横贯正文），知识库取那张分栏表的
   * 左栏与阅读区——两者都是边框盒，各自的内边距不参与，量到的正是那张表的两沿。
   */
  return [
    read('plugins', '[data-page-body="plugins"]', '[data-testid="workbar-title"]', '.ant-tabs-nav', '.ant-tabs-nav'),
    read('wiki', '[data-page-body="wiki"]', '[data-testid="workbar-title"]', '[data-view="wiki"] aside', '[data-view="wiki"] main'),
    read('agents', '[data-page-body="agents"]', '[data-testid="workbar-title"]', '.ant-tabs-nav', '.ant-tabs-nav'),
  ];
})()`;

interface PageGutter {
  readonly pane: string;
  readonly paddingLeft: string;
  readonly paddingRight: string;
  readonly paddingTop: string;
  readonly paddingBottom: string;
  readonly titleLeft: number;
  readonly titleTop: number;
  readonly spanLeft: number;
  readonly spanRight: number;
}

let server: ViteDevServer;
let browser: Browser;
let page: Page;
let rhythm: readonly TabRhythm[] = [];
let titles: { readonly plugins: TitleBand; readonly agents: TitleBand };
let gutters: readonly PageGutter[] = [];

async function measure(pane: string): Promise<readonly TabRhythm[]> {
  const tabs = page.locator(`[data-pane="${pane}"] .ant-tabs-tab`);
  await tabs.first().waitFor();
  const count = await tabs.count();
  const rows: TabRhythm[] = [];
  for (let index = 0; index < count; index += 1) {
    await tabs.nth(index).click();
    const tab = (await tabs.nth(index).innerText()).replace(/\s+/gu, ' ').trim();
    // 切档后等 antd 把这一档标成当前档；轮询到位即走，不睡固定时长。
    await page.waitForFunction(
      ([selector, at]: readonly [string, number]) => {
        const all = document.querySelectorAll(`${selector} .ant-tabs-tab`);
        return all[at]?.classList.contains('ant-tabs-tab-active') === true;
      },
      [`[data-pane="${pane}"]`, index] as const,
    );
    const probed = (await page.evaluate(`((${RHYTHM_PROBE})(${JSON.stringify(pane)}))`)) as Omit<
      TabRhythm,
      'pane' | 'tab'
    >;
    rows.push({ pane, tab, ...probed });
  }
  return rows;
}

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    plugins: [react()],
    // 工作区内的包一律从 `src` 读，理由见 `vitest.alias.ts` 的头注释。
    resolve: { alias: { ...TEST_ALIAS } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  browser = await chromium.launch({
    ...(process.env['TOPOS_BROWSER_CHANNEL'] === undefined
      ? {}
      : { channel: process.env['TOPOS_BROWSER_CHANNEL'] }),
  });
  page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  page.setDefaultTimeout(10_000);
  page.on('pageerror', (error) => console.error(error));
  await page.goto(`${server.resolvedUrls?.local[0] ?? ''}test/tab-body-rhythm.html`);
  await page.locator('[data-pane="agents"] .ant-tabs-nav').waitFor();
  rhythm = [
    ...(await measure('plugins')),
    ...(await measure('automation')),
    ...(await measure('agents')),
  ];
  titles = (await page.evaluate(TITLE_PROBE)) as typeof titles;
  gutters = (await page.evaluate(GUTTER_PROBE)) as readonly PageGutter[];
  console.log(JSON.stringify(rhythm, null, 1));
  console.log(JSON.stringify(titles));
  console.log(JSON.stringify(gutters, null, 1));
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

describe('页签那一带的节奏', () => {
  it('插件、模板、智能体目录和运行时的首行与首卡共用紧凑上沿', async () => {
    const cases = [
      {
        pane: 'plugins',
        tab: 0,
        row: 'header:has([data-capability-group-title])',
        card: '[data-connector-card]',
      },
      {
        pane: 'automation',
        tab: 1,
        row: '[data-automation-templates] [role="tablist"]',
        card: '[data-automation-template]',
      },
      { pane: 'agents', tab: 0, row: '[data-summon-categories]', card: '[data-summon-card]' },
      {
        pane: 'agents',
        tab: 2,
        row: '[data-collaboration-view="external"] section > header',
        card: '[data-collaboration-view="external"] section > div:nth-child(2) > *',
      },
    ] as const;
    const gap = rhythm[0]?.stackGap ?? Number.NaN;
    const actual = [];
    for (const entry of cases) {
      await page.locator(`[data-pane="${entry.pane}"] .ant-tabs-tab`).nth(entry.tab).click();
      await page.locator(`[data-pane="${entry.pane}"] ${entry.card}`).first().waitFor();
      const geometry = await page.evaluate(({ pane, row, card }) => {
        const host = document.querySelector(`[data-pane="${pane}"]`);
        const line = host?.querySelector('.ant-tabs-nav');
        const rowNode = host?.querySelector(row);
        const cardNode = host?.querySelector(card);
        if (!line || !rowNode || !cardNode) {
          throw new Error(`${pane}: 缺少测量节点`);
        }
        const navBottom = line.getBoundingClientRect().bottom;
        const rowBox = rowNode.getBoundingClientRect();
        const cardBox = cardNode.getBoundingClientRect();
        return {
          first: Math.round(rowBox.top - navBottom),
          band: Math.round(rowBox.height),
          card: Math.round(cardBox.top - navBottom),
        };
      }, entry);
      actual.push(`${entry.pane}/${entry.tab}=${JSON.stringify(geometry)}`);
    }
    expect(actual, actual.join(' ')).toEqual(
      cases.map(
        (entry) =>
          `${entry.pane}/${entry.tab}=${JSON.stringify({ first: gap, band: gap * 2, card: gap * 4 })}`,
      ),
    );
  });

  it('窄窗口与减少动态效果下，分类键盘操作仍留出卡片间距', async () => {
    await page.setViewportSize({ width: 700, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(() => document.documentElement.setAttribute('data-scheme', 'dark'));
    try {
      await page.locator('[data-pane="agents"] .ant-tabs-tab').first().click();
      const category = page.locator('[data-pane="agents"] [data-summon-categories] button').nth(1);
      await category.focus();
      await category.press('Enter');
      await expect.poll(() => category.getAttribute('aria-pressed')).toBe('true');
      const cards = page.locator('[data-pane="agents"] [data-summon-card]');
      await expect.poll(() => cards.count()).toBe(1);
      const spacing = await page.evaluate(() => {
        const row = document.querySelector('[data-pane="agents"] [data-summon-categories]');
        const grid = row?.nextElementSibling;
        if (!row || !grid) {
          throw new Error('窄窗口分类或卡片缺失');
        }
        return {
          measured: Math.round(
            grid.getBoundingClientRect().top - row.getBoundingClientRect().bottom,
          ),
          token: Number.parseFloat(getComputedStyle(row.parentElement as Element).rowGap),
        };
      });
      expect(spacing.measured).toBe(spacing.token);
    } finally {
      await page.evaluate(() => document.documentElement.removeAttribute('data-scheme'));
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.setViewportSize({ width: 1200, height: 900 });
    }
  });

  it('窄窗口下定时任务模板分类可横向滚动到最后一项，卡片间距保持一致', async () => {
    await page.setViewportSize({ width: 300, height: 900 });
    try {
      await page.locator('[data-pane="automation"] .ant-tabs-tab').nth(1).click();
      await page.locator('[data-pane="automation"] [aria-label="模板分类"]').evaluate((element) => {
        element.scrollLeft = element.scrollWidth;
      });
      const category = page
        .locator('[data-pane="automation"] [data-automation-template-category]')
        .last();
      await category.focus();
      await category.press('Enter');
      await expect.poll(() => category.getAttribute('aria-selected')).toBe('true');
      const geometry = await page.evaluate(() => {
        const row = document.querySelector('[data-pane="automation"] [aria-label="模板分类"]');
        const grid = row?.nextElementSibling;
        const last = row?.querySelector('[data-automation-template-category]:last-child');
        if (!row || !grid || !last) {
          throw new Error('定时任务模板分类或卡片缺失');
        }
        const rowBox = row.getBoundingClientRect();
        const lastBox = last.getBoundingClientRect();
        const focusStyle = getComputedStyle(last);
        const focusExtent = Math.max(
          0,
          Number.parseFloat(focusStyle.outlineWidth) + Number.parseFloat(focusStyle.outlineOffset),
        );
        return {
          scrollable: row.scrollWidth > row.clientWidth,
          reachedLast: row.scrollLeft > 0,
          lastVisible: lastBox.left >= rowBox.left - 1 && lastBox.right <= rowBox.right + 1,
          focusVisible: last.matches(':focus-visible'),
          focusRingContained:
            lastBox.top - focusExtent >= rowBox.top &&
            lastBox.bottom + focusExtent <= rowBox.bottom,
          spacing: Math.round(
            grid.getBoundingClientRect().top - row.getBoundingClientRect().bottom,
          ),
          token: Number.parseFloat(getComputedStyle(row.parentElement as Element).rowGap),
        };
      });
      expect(geometry.scrollable, JSON.stringify(geometry)).toBe(true);
      expect(geometry.reachedLast).toBe(true);
      expect(geometry.lastVisible).toBe(true);
      expect(geometry.focusVisible).toBe(true);
      expect(geometry.focusRingContained).toBe(true);
      expect(geometry.spacing).toBe(geometry.token);
    } finally {
      await page.setViewportSize({ width: 1200, height: 900 });
    }
  });

  it('三个页面每一档的正文都是一个单列栈', () => {
    expect(rhythm.length, '一档都没量到，这条守卫等于没跑').toBeGreaterThan(9);
    expect(rhythm.filter((row) => row.columnChildren !== 1).map((row) => row.tab)).toEqual([]);
    expect(rhythm.filter((row) => !(row.stackGap > 0)).map((row) => row.tab)).toEqual([]);
  });

  it('列里每一段之间的那一跳，处处相同', () => {
    const gap = rhythm[0]?.stackGap ?? Number.NaN;
    expect(
      rhythm.flatMap((row) =>
        row.jumps
          .filter((jump) => Math.abs(jump - gap) > 0.5)
          .map((jump) => `${row.tab}=${String(jump)}`),
      ),
    ).toEqual([]);
  });

  it('页签线到第一段，与那一列声明的行距，是同一笔', () => {
    // 断的是「这几个数彼此相等」，不是某个像素数——值由 `--space-tab-body` 定。
    const gap = rhythm[0]?.stackGap ?? Number.NaN;
    expect(rhythm.map((row) => `${row.pane}/${row.tab}=${String(row.stackGap)}`)).toEqual(
      rhythm.map((row) => `${row.pane}/${row.tab}=${String(gap)}`),
    );
    expect(rhythm.map((row) => `${row.pane}/${row.tab}=${String(row.firstSegment)}`)).toEqual(
      rhythm.map((row) => `${row.pane}/${row.tab}=${String(gap)}`),
    );
  });

  it('正文那一列里没有一段自己写纵向 margin', () => {
    expect(rhythm.flatMap((row) => row.strayMargins.map((one) => `${row.tab}: ${one}`))).toEqual(
      [],
    );
  });

  it('以文字打头的那几档，页签线到第一行文字落在同一处', () => {
    const leading = rhythm.filter((row) => row.textLeading);
    expect(leading.length, '一档都没分到"以文字打头"，分档判据已经失效').toBeGreaterThan(3);
    const tops = leading.map((row) => row.textTop);
    const spread = Math.max(...tops) - Math.min(...tops);
    expect(
      spread <= TOLERANCE,
      `以文字打头的几档对不齐：${leading.map((row) => `${row.tab}=${String(row.textTop)}`).join(' ')}`,
    ).toBe(true);
  });
});

describe('页标题那一带', () => {
  it('智能体页的标题与插件页取同一档字号字重', () => {
    expect(titles.agents.fontSize).toBe(titles.plugins.fontSize);
    expect(titles.agents.fontWeight).toBe(titles.plugins.fontWeight);
  });

  it('标题底沿到页签顶，两页是同一笔', () => {
    expect(titles.agents.toTabs).toBe(titles.plugins.toTabs);
  });

  it('两页那一枚动作都摆在页签栏里', () => {
    expect([titles.plugins.actionInTabBar, titles.agents.actionInTabBar]).toEqual([true, true]);
  });

  it('Windows 只为插件页标题补回压缩标题栏时减少的顶部留白', async () => {
    const readPadding = async (): Promise<readonly [number, number]> =>
      page.evaluate(() => {
        const plugin = document.querySelector<HTMLElement>(
          '[data-pane="plugins"] [data-workbar-layout="pane"]',
        );
        const agent = document.querySelector<HTMLElement>(
          '[data-pane="agents"] [data-workbar-layout="pane"]',
        );
        if (plugin === null || agent === null) {
          throw new Error('插件页或智能体页标题带缺失');
        }
        return [
          Number.parseFloat(getComputedStyle(plugin).paddingTop),
          Number.parseFloat(getComputedStyle(agent).paddingTop),
        ] as const;
      });

    await page.evaluate(() => {
      document.documentElement.dataset.platform = 'windows';
      document.documentElement.dataset.titlebar = 'overlay';
    });
    expect(await readPadding()).toEqual([16, 10]);

    await page.evaluate(() => {
      document.documentElement.dataset.platform = 'macos';
    });
    const macos = await readPadding();
    expect(macos[0]).toBe(macos[1]);

    await page.evaluate(() => {
      delete document.documentElement.dataset.platform;
      delete document.documentElement.dataset.titlebar;
    });
  });
});

describe('页面滚动范围', () => {
  it('智能体与插件页都由宿主正文滚动，页签随内容离开视口', async () => {
    await page.locator('[data-pane="agents"] .ant-tabs-tab').first().click();
    await page.locator('[data-pane="agents"] [data-summon-categories] button').first().click();
    const agents = page.locator('[data-page-body="agents"]');
    const plugins = page.locator('[data-page-body="plugins"]');
    const nav = page.locator('[data-pane="agents"] .ant-tabs-nav');
    const holder = page.locator('[data-pane="agents"] .ant-tabs-body-holder');
    const cards = page.locator('[data-pane="agents"] [data-summon-card]');
    await expect.poll(() => cards.count()).toBeGreaterThan(10);

    const before = await nav.evaluate((node) => node.getBoundingClientRect().top);
    const geometry = await page.evaluate(() => {
      const agentBody = document.querySelector<HTMLElement>('[data-page-body="agents"]');
      const pluginBody = document.querySelector<HTMLElement>('[data-page-body="plugins"]');
      const tabBody = document.querySelector<HTMLElement>(
        '[data-pane="agents"] .ant-tabs-body-holder',
      );
      if (!agentBody || !pluginBody || !tabBody) {
        throw new Error('滚动范围测量节点缺失');
      }
      return {
        agentScrollable: agentBody.scrollHeight > agentBody.clientHeight,
        pluginRight: pluginBody.getBoundingClientRect().right,
        agentRight: agentBody.getBoundingClientRect().right,
        nestedScrollable: tabBody.scrollHeight > tabBody.clientHeight,
      };
    });
    await agents.evaluate((node) => {
      node.scrollTop = 240;
      node.dispatchEvent(new Event('scroll'));
    });
    await expect.poll(() => agents.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
    const after = await nav.evaluate((node) => node.getBoundingClientRect().top);

    expect(geometry.agentScrollable, JSON.stringify(geometry)).toBe(true);
    expect(geometry.nestedScrollable, JSON.stringify(geometry)).toBe(false);
    expect(geometry.agentRight).toBe(geometry.pluginRight);
    expect(after).toBeLessThan(before);
    expect(await holder.evaluate((node) => node.scrollTop)).toBe(0);
    await agents.evaluate((node) => {
      node.scrollTop = 0;
    });
    await plugins.evaluate((node) => {
      node.scrollTop = 0;
    });
  });
});

/**
 * **页面四周留白只有一个来源**（规则见 `rules/ux-design-principles.md` 四之六）。
 *
 * 这几条判的是「三屏取到的是同一个值」，不是某个像素数：`--space-page-inline` 是
 * `clamp(28px, 4vw, 56px)`，屏幕多宽它就是多少，写死一个数的用例第一次换视口就误红。
 */
describe('页面四周那一圈留白', () => {
  it('三屏的左右页边距由同一个来源出，值处处相同', () => {
    expect(gutters.length, '一屏都没量到，这条守卫等于没跑').toBe(3);
    const first = gutters[0];
    expect(
      Number.parseFloat(first?.paddingLeft ?? '0'),
      '页边距量到 0，说明量错了层',
    ).toBeGreaterThan(0);
    expect(gutters.map((one) => `${one.pane}=${one.paddingLeft}/${one.paddingRight}`)).toEqual(
      gutters.map((one) => `${one.pane}=${first?.paddingLeft ?? ''}/${first?.paddingRight ?? ''}`),
    );
  });

  it('三屏的页标题落在同一条左边界上', () => {
    const left = gutters[0]?.titleLeft ?? Number.NaN;
    expect(gutters.map((one) => `${one.pane}=${String(one.titleLeft)}`)).toEqual(
      gutters.map((one) => `${one.pane}=${String(left)}`),
    );
  });

  /*
   * **上沿那一笔现在只有一个主人**：三屏的标题都由工作栏出
   * （`.bar[data-workbar-layout='pane']`，`topos-agent-modal-builders`）。智能体那一档从前
   * 自己画一个 `<h1>` 并另读一遍同一个 token——这一条当时守的就是“两处别漂”，
   * 而现在它守的是“真的只剩一处”：同一个元素、同一条规则。
   */
  it('两屏的页标题落在同一条上边界上', () => {
    const tops = gutters.map((one) => one.titleTop);
    expect(Math.max(...tops) - Math.min(...tops)).toBe(0);
  });

  /*
   * **正文最宽那一块的左右两沿，也在同一条线上。** 上一条只看了容器声明了什么；
   * 页面完全可以在容器里面再自己垫一圈——知识库那一屏从前就是（宿主不出、它自己出
   * 另一档），而容器的内边距那时读出来是 0。
   */
  it('三屏正文那一块的左右两沿落在同一条线上', () => {
    const left = gutters[0]?.spanLeft ?? Number.NaN;
    const right = gutters[0]?.spanRight ?? Number.NaN;
    expect(gutters.map((one) => `${one.pane}=${String(one.spanLeft)}`)).toEqual(
      gutters.map((one) => `${one.pane}=${String(left)}`),
    );
    expect(gutters.map((one) => `${one.pane}=${String(one.spanRight)}`)).toEqual(
      gutters.map((one) => `${one.pane}=${String(right)}`),
    );
  });

  /**
   * **MCP 那一档：工具行与卡片之间必须有缝。**
   *
   * 这一处上面那条通扫**看不见**：它的正文是 正文 → center → section → [工具行, 卡片网格]，
   * 而通扫只钻一层，到 center 时看见的是"只有一个孩子"，于是这一档的段间跳距算出来是空表。
   * 屏幕上的现象是卡片直接贴着工具行，而守卫全绿——**用户先看见了**。
   *
   * 那道缝从前靠 `.toolbar { margin-bottom }` 撑着，在「正文各段不自己写 margin」那一轮
   * 被当作野 margin 删掉。正解是让那一层也成为单列栈取同一个 token，不是把 margin 加回来。
   *
   * 判的是几何（有没有缝），不是 CSS 取值——`topos/no-presentation-assertion` 禁的是后者。
   */
  it('MCP 那一档的工具行与卡片之间有缝', async () => {
    const tabs = page.locator('[data-pane="plugins"] .ant-tabs-tab');
    await tabs.first().waitFor();
    const count = await tabs.count();
    await tabs.nth(count - 1).click();
    const gap = await page.evaluate(() => {
      const list = document.querySelector('[data-mcp-list]');
      const head = list?.firstElementChild;
      const cards = head?.nextElementSibling;
      if (!head || !cards) {
        return { error: '这一档的工具行或卡片区没找到' };
      }
      return {
        gap: Math.round(cards.getBoundingClientRect().top - head.getBoundingClientRect().bottom),
      };
    });

    expect(gap, JSON.stringify(gap)).not.toHaveProperty('error');
    expect((gap as { gap: number }).gap, '卡片贴着工具行了').toBeGreaterThan(0);
  });
});
