import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * **两张创建表单收进弹窗之后，滚的是弹窗正文，不是整页**（`topos-agent-modal-builders` D4）。
 *
 * ## 为什么必须在真浏览器里量
 *
 * jsdom 没有布局：`scrollHeight`、`getBoundingClientRect` 全是 0，"有没有出滚动条"
 * 与"标题跟着滚没滚走"在那儿一个字也断不出来。**本批刚因此漏过一次**——
 * `.ant-tabs-content-holder` 这个类在这一版 antd 的 DOM 里根本不存在，
 * 规则打在空气上，CSS 不报错、用例也断不到，用户直接撞见"页面不能滚"。
 *
 * ## 量哪三件事
 *
 *  1. **正文那一层真的是滚动区**：`.ant-modal-body` 的 `scrollHeight` 大于它的可见高度；
 *  2. **滚起来之后标题与动作条一动不动**：滚之前与滚之后两者的视口矩形逐位相同；
 *  3. **整页没被撑开**：弹窗高度不超过视口，页面自己不出滚动条。
 *
 * 第 3 条单独立一条，是因为前两条在"整页一起滚"的形态下也可能碰巧成立
 * （正文那层恰好也溢出），而那正是这一版要修的病。
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const packages = path.resolve(root, '..');

/** 视口刻意压矮：两张表都比它高，不然量不到"谁在滚"。 */
const VIEWPORT = { width: 1280, height: 620 };

interface ModalScroll {
  /** 正文可滚的距离（`scrollHeight − clientHeight`）。0 即这一层根本不滚。 */
  readonly scrollable: number;
  /** 滚到底之后，标题与动作条的视口矩形有没有动过。 */
  readonly headerMoved: number;
  readonly footerMoved: number;
  /** 弹窗高度与视口高度之差；正数即弹窗比视口高。 */
  readonly overflow: number;
  /** 弹窗左右任一侧超出视口的距离。0 即完整留在视口内。 */
  readonly horizontalOverflow: number;
  /** 文档自己可滚的距离。**整页不该滚。** */
  readonly pageScrollable: number;
  /** 滚完之后正文真的位移了多少——0 即这次"滚"根本没发生，上面两条会假绿。 */
  readonly scrolled: number;
  /**
   * 动作条里相邻两枚按钮之间的水平间隙。**0 即它们贴在一起。**
   *
   * 这一格量的是几何关系不是 CSS 取值（`topos/no-presentation-assertion` 禁的是后者）：
   * 判「两枚按钮之间有没有缝」，不判那道缝是 8px 还是 12px。
   */
  readonly footerGap: number;
}

/**
 * 此刻真在屏幕上的那一个弹窗。
 *
 * **不能用 `querySelector` 直接拿第一个**：关掉的那一个在离场动画走完前仍然挂在
 * DOM 里，且 `offsetHeight` 是 0。实测踩过：“高度与变换后的高度相等”在那个隐起来的
 * 节点上是 `|0 − 0| = 0`，于是等待条件立刻成立，接着去量另一个还在放大的弹窗——
 * 量出来的位移是缩放的，不是滚动的。
 */
const VISIBLE_MODAL = String.raw`(() => {
  const all = [...document.querySelectorAll('.ant-modal-root .ant-modal')];
  return all.filter((one) => one.offsetHeight > 0).at(-1) ?? null;
})()`;

const PROBE = String.raw`(async () => {
  const modal = ${VISIBLE_MODAL};
  if (modal === null) {
    throw new Error('屏幕上一个弹窗都没有');
  }
  const body = modal.querySelector('.ant-modal-body');
  const header = modal.querySelector('.ant-modal-header');
  const footer = modal.querySelector('.ant-modal-footer');
  if (!body || !header || !footer) {
    throw new Error('弹窗里找不到 body / header / footer：类名要去真实 DOM 里核');
  }
  const round = (value) => Math.round(value * 100) / 100;
  const keys = [...footer.querySelectorAll('button')];
  if (keys.length < 2) {
    throw new Error('动作条里少于两枚按钮，量不到它们之间那道缝');
  }
  const boxes = keys.map((one) => one.getBoundingClientRect()).sort((a, b) => a.left - b.left);
  const footerGap = Math.min(
    ...boxes.slice(1).map((box, index) => box.left - boxes[index].right),
  );
  const before = { header: header.getBoundingClientRect().top, footer: footer.getBoundingClientRect().top };
  const modalBox = modal.getBoundingClientRect();
  const scrollable = body.scrollHeight - body.clientHeight;
  body.scrollTop = body.scrollHeight;
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  return {
    footerGap: round(footerGap),
    scrollable: round(scrollable),
    scrolled: round(body.scrollTop),
    headerMoved: round(Math.abs(header.getBoundingClientRect().top - before.header)),
    footerMoved: round(Math.abs(footer.getBoundingClientRect().top - before.footer)),
    overflow: round(modalBox.height - window.innerHeight),
    horizontalOverflow: round(Math.max(0, -modalBox.left, modalBox.right - window.innerWidth)),
    pageScrollable: round(document.documentElement.scrollHeight - window.innerHeight),
  };
})()`;

let server: ViteDevServer;
let browser: Browser;
let page: Page;
let agent: ModalScroll;
let team: ModalScroll;
let narrowTeam: ModalScroll;
let agentRows = 0;
let teamRows = 0;
let catalogHorizontalOverflow = 0;
let narrowCatalogHorizontalOverflow = 0;

async function openAndProbe(action: string): Promise<ModalScroll> {
  await page.getByRole('button', { name: action }).click();
  await page.locator('.ant-modal-root .ant-modal-body').waitFor();
  /*
   * **弹窗落定的判据：变换后的高度等于布局高度。** 入场动画已经在夹具那一层
   * 关掉了（`agent-builder-modal.html` 里写着为什么），这一条只是确认它真的上屏了。
   */
  await page.waitForFunction(`(() => {
    const modal = ${VISIBLE_MODAL};
    return modal !== null && Math.abs(modal.getBoundingClientRect().height - modal.offsetHeight) < 1;
  })()`);
  const probed = (await page.evaluate(PROBE)) as ModalScroll;
  await page.keyboard.press('Escape');
  await page.locator('.ant-modal-root .ant-modal-body').waitFor({ state: 'hidden' });
  return probed;
}

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    plugins: [react()],
    // 本包与平台界面库一律从 `src` 读（与 `vitest.config.ts` 同一条理由）。
    resolve: {
      alias: {
        '@topos/plugin-ui-api': path.join(packages, 'topos-plugin-ui-api/src/index.ts'),
        '@topos/ui': path.join(packages, 'topos-ui/src'),
        '@': path.join(root, 'src'),
      },
    },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  browser = await chromium.launch({
    ...(process.env['TOPOS_BROWSER_CHANNEL'] === undefined
      ? {}
      : { channel: process.env['TOPOS_BROWSER_CHANNEL'] }),
  });
  page = await browser.newPage({ viewport: VIEWPORT });
  page.setDefaultTimeout(10_000);
  page.on('pageerror', (error) => console.error(error));
  await page.goto(`${server.resolvedUrls?.local[0] ?? ''}test/surface/agent-builder-modal.html`);
  await page.locator('[data-view="agent-collaboration"] .ant-tabs-nav').waitFor();
  agentRows = await page.locator('[data-agent-catalog="owner"] [data-agent-row]').count();
  catalogHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  agent = await openAndProbe('添加 Agent');
  await page.locator('[data-tab="teams"]').click();
  teamRows = await page.locator('[data-team-row]').count();
  team = await openAndProbe('组建 Agent 小队');
  await page.setViewportSize({ width: 390, height: VIEWPORT.height });
  narrowCatalogHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  narrowTeam = await openAndProbe('组建 Agent 小队');
  console.log(
    JSON.stringify(
      {
        agentRows,
        teamRows,
        catalogHorizontalOverflow,
        narrowCatalogHorizontalOverflow,
        agent,
        team,
        narrowTeam,
      },
      null,
      1,
    ),
  );
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

describe('两张创建表单的弹窗', () => {
  it('owner 在真浏览器里画出 Agent 与小队目录，页面没有横向溢出', () => {
    expect(agentRows).toBeGreaterThan(0);
    expect(teamRows).toBeGreaterThan(0);
    expect(catalogHorizontalOverflow).toBeLessThanOrEqual(0);
  });

  it('390px 窗口下目录与组建弹层均不横向溢出', () => {
    expect(narrowCatalogHorizontalOverflow).toBeLessThanOrEqual(0);
    expect(narrowTeam.horizontalOverflow).toBe(0);
    expect(narrowTeam.overflow).toBeLessThanOrEqual(0);
    expect(narrowTeam.pageScrollable).toBe(0);
  });

  it('两张表都比这个视口高，因此这一组量得到"谁在滚"', () => {
    // 不成立的话下面几条全是假绿：一张装得下的表当然不需要谁滚。
    expect(agent.scrollable).toBeGreaterThan(0);
    expect(team.scrollable).toBeGreaterThan(0);
    expect(agent.scrolled).toBeGreaterThan(0);
    expect(team.scrolled).toBeGreaterThan(0);
  });

  /**
   * **余量取一个像素，而不是正好为零。**
   *
   * 实测下来两处各有亚像素的抖动（0.01 / 0.53）：那是子像素布局的舍入，
   * 不是“跟着滚走了”。**一个像素仍然有区分力**：把动作条写回正文里，
   * 它会随正文滚掉几百个像素（实测变异：417）。收成 `toEqual([0, 0])` 的话，
   * 这一条会在字体渲染换了一个版本之后长期误红。
   */
  it('滚到底之后标题与动作条停在原处', () => {
    const moved = [
      `agent.header=${String(agent.headerMoved)}`,
      `agent.footer=${String(agent.footerMoved)}`,
      `team.header=${String(team.headerMoved)}`,
      `team.footer=${String(team.footerMoved)}`,
    ];
    const kept = [agent.headerMoved, agent.footerMoved, team.headerMoved, team.footerMoved].every(
      (value) => value < 1,
    );

    expect(kept, `标题或动作条跟着正文走了：${moved.join(' ')}`).toBe(true);
  });

  it('弹窗不超出视口，整页自己不滚', () => {
    expect(agent.overflow).toBeLessThanOrEqual(0);
    expect(team.overflow).toBeLessThanOrEqual(0);
    expect([agent.pageScrollable, team.pageScrollable]).toEqual([0, 0]);
  });

  /**
   * **动作条里的按钮不许贴在一起。**
   *
   * 出过一次：标题带搬进工作栏时，`.actions` 的**基础那条规则**（`display: flex` + `gap`）
   * 被一起删掉了，只剩容器查询里那一条 `flex-wrap`。于是两枚按钮退化成行内排布，
   * 屏幕上「取消」与「保存 Agent」严丝合缝地粘着。
   *
   * **「没有无主类」那条守卫拦不住它**——类确实还被引用着，只是基础规则没了。
   * 这一条因此判几何：两枚之间那道缝要真的存在。
   */
  it('动作条里两枚按钮之间有缝', () => {
    expect(agent.footerGap, `自定义 Agent 那张表贴在一起了`).toBeGreaterThan(0);
    expect(team.footerGap, `组建小队那张表贴在一起了`).toBeGreaterThan(0);
  });
});
