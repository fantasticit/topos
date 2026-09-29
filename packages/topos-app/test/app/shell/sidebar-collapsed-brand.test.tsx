/**
 * **侧栏收起时，那枚按钮先是产品标志，指上去才是展开图标。**
 *
 * 用户原话：「侧边栏收起的时候要展示产品图标，鼠标放上去再展示展开图标。」
 *
 * 侧栏一收，整条栏上就只剩这一枚按钮——它此刻同时是这个产品在屏幕上唯一的脸。
 *
 * 判据落在**结构**上（两层都在不在、挂没挂得上那两个类），不落在"此刻谁可见"：
 * 可见与否由 `:hover` / `:focus-visible` 决定，而 jsdom 不做样式层叠也没有真实指针，
 * 在这里断言"透明度是几"只能断出假绿。几何与观感由实机截图说。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';

afterEach(cleanup);

function draw(collapsed: boolean) {
  return render(
    <App
      initial={{
        ...initialState(),
        workspaceId: 'w1',
        route: 'launchpad',
        sidebarCollapsed: collapsed,
      }}
      workspaces={[{ id: 'w1', name: 'alpha' }]}
    />,
  );
}

function toggleOf(): Element | null {
  return document.querySelector('[data-collapse-sidebar]');
}

describe('侧栏收起时的那枚按钮', () => {
  it('收起时按钮里同时有产品标志与展开图标两层', () => {
    draw(true);
    const face = toggleOf()?.querySelector('[data-sidebar-toggle-face]');

    expect(face).not.toBeNull();
    expect(face?.querySelector('img[data-toggle-layer="mark"]')).not.toBeNull();
    expect(face?.querySelector('[data-toggle-layer="panel"]')).not.toBeNull();
  });

  it('收起态为独立标志挂载亮暗两份完整资产', () => {
    draw(true);
    const face = toggleOf()?.querySelector('[data-sidebar-toggle-face]');
    const light = face?.querySelector('img[data-brand-theme="light"]');
    const dark = face?.querySelector('img[data-brand-theme="dark"]');

    expect(light?.getAttribute('src')).toContain('xiaoda-mark.png');
    expect(dark?.getAttribute('src')).toContain('xiaoda-mark-dark.png');
    expect(light?.getAttribute('aria-hidden')).toBe('true');
    expect(dark?.getAttribute('aria-hidden')).toBe('true');
  });

  /**
   * **切换规则落在样式表里，判据也得落在那儿。**
   *
   * jsdom 不做层叠、也没有真实指针：在这里断言"此刻谁可见"只能断出假绿
   * （实测变异——两层换成同一个类、产品标志整层藏掉，断 DOM 的用例全绿）。
   * 所以这一条读的是**规则在不在**，与 `turn-state-style.test.ts` 同一口径；
   * 观感由实机截图说。
   */
  it('样式表里：四档可见性逐档断到值，不只是"规则在不在"', () => {
    const sheet = readFileSync(
      path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        '../../../src/shared/ui/sidebar.module.css',
      ),
      'utf8',
    ).replace(/\/\*[\s\S]*?\*\//g, '');

    /*
     * **断的是每一档的那个数，不是选择器出现过。**
     *
     * 上一版只断"存在一条同时含 `:hover` 与 `.togglePanel` 的规则"——独立评审实跑了
     * 变异：把 hover 那两条的 `opacity` 对调（指上去反而只剩产品标志，即用户诉求的
     * 反面）、删掉 `.toggleMark` 的缺省档（展开态白标志压在收起图标上），**用例全绿**。
     * 规则"在不在"守住了，规则"对不对"一条没守。
     */
    const declaration = (selector: string, property: string): string | undefined =>
      new RegExp(`${selector}[^{]*\\{[^}]*${property}:\\s*([^;}]+)`, 'u').exec(sheet)?.[1]?.trim();

    // ① 展开态：品牌那一层收着——它的位置归左边那枚 lockup。
    expect(declaration('\\.toggleMark', 'opacity')).toBe('0');
    // ② 收起态：品牌摆出来，展开图标让位。
    expect(declaration("\\.sider\\[data-collapsed='true'\\] \\.toggleMark", 'opacity')).toBe('1');
    expect(declaration("\\.sider\\[data-collapsed='true'\\] \\.togglePanel", 'opacity')).toBe('0');
    // ③ 指上去 / 键盘停上去：两者对调。两档都要有，只写 hover 的话键盘用户永远看不到。
    expect(declaration(':hover \\.toggleMark', 'opacity')).toBe('0');
    expect(declaration(':hover \\.togglePanel', 'opacity')).toBe('1');
    expect(sheet).toMatch(/:focus-visible[^{]*\.togglePanel/u);
    expect(sheet).toMatch(/:focus-visible[^{]*\.toggleMark/u);
  });

  /** 收起态使用独立 Logo，因此仍将标志裁成圆形。 */
  it('收起态产品标志为圆形', () => {
    const read = (file: string): string =>
      readFileSync(
        path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/shared/ui/', file),
        'utf8',
      ).replace(/\/\*[\s\S]*?\*\//g, '');
    const radiusOf = (sheet: string, selector: string): string | undefined =>
      new RegExp(`${selector}\\s*\\{[^}]*border-radius:\\s*([^;}]+)`, 'u').exec(sheet)?.[1]?.trim();

    expect(radiusOf(read('sidebar.module.css'), '\\.toggleMark')).toBe('50%');
  });

  it('收起后的独立产品标志放大到 38px，几乎填满 40px 按钮', () => {
    const read = (file: string): string =>
      readFileSync(
        path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/shared/ui/', file),
        'utf8',
      ).replace(/\/\*[\s\S]*?\*\//g, '');
    const valueOf = (sheet: string, selector: string, property: string): string | undefined =>
      new RegExp(`${selector}[^\\{]*\\{[^}]*${property}:\\s*([^;}]+)`, 'u')
        .exec(sheet)?.[1]
        ?.trim();

    const sidebar = read('sidebar.module.css');
    expect(valueOf(sidebar, "\\.sider\\[data-collapsed='true'\\] \\.toggleFace", 'width')).toBe(
      '38px',
    );
    expect(valueOf(sidebar, "\\.sider\\[data-collapsed='true'\\] \\.toggleFace", 'height')).toBe(
      '38px',
    );
    expect(valueOf(sidebar, "\\.sider\\[data-collapsed='true'\\] \\.togglePanel", 'width')).toBe(
      '18px',
    );
  });

  /**
   * **产品标志是装饰，不进读屏。** 按钮自己已经有 `aria-label`（「展开侧边栏」），
   * 标志再报一次名字只会让读屏用户听到两遍，而其中一遍答不出"按下去会发生什么"。
   */
  it('产品标志对读屏隐藏，按钮自己说得出要做什么', () => {
    draw(true);
    const mark = toggleOf()?.querySelector('img');

    expect(mark?.getAttribute('aria-hidden')).toBe('true');
    expect(mark?.getAttribute('alt')).toBe('');
    expect(toggleOf()?.getAttribute('aria-label')).toBe('展开侧边栏');
  });

  /** 展开态：两层结构不变（样式表按收起态挑），按钮改口说「收起侧边栏」。 */
  it('展开时按钮说的是收起', () => {
    draw(false);

    expect(toggleOf()?.getAttribute('aria-label')).toBe('收起侧边栏');
  });

  /**
   * **那条分隔线的判据，真的挂在渲染出来的那个节点上。**
   *
   * `layout.module.css` 用 `.responsiveSider[data-collapsed='true']::after` 决定收起时
   * 让开窗口控件那一行（红绿灯）。这个判据横跨两层：样式表写选择器、`AppShell` 写属性。
   * **两份读样式表文本的用例（`sidebar-divider` / `workspace-backdrop`）都看不见第二层**
   * ——属性没透传、或者透传成了别的名字，那条线就原样横穿红绿灯，而它们仍然全绿。
   *
   * 这一条只补那半边：渲染一次，确认属性确实落在那个带 `.responsiveSider` 的节点上，
   * 并且**两态的取值不同**（只断"属性在"的话，写死 `data-collapsed="true"` 也能骗过去）。
   *
   * 它守不住的：线在屏幕上到底避开没避开红绿灯。那由实机像素说，`sidebar-divider`
   * 开头那段记着实测数。
   */
  it('收起态这个判据挂在真实渲染出来的侧栏节点上', () => {
    for (const collapsed of [true, false]) {
      cleanup();
      draw(collapsed);
      const sider = document.querySelector('[data-collapsed]');

      /*
       * **两个类名必须在同一个节点上**：CSS 那条 (0,3,1) 的规则写的是
       * `.root .responsiveSider[data-collapsed='true']::after`，靠的就是
       * `.responsiveSider` 与 antd 的 `.ant-layout-sider` 落在同一个 `<aside>` 上。
       * antd 哪天把外层包一层、把 `className` 挪走，规则静默失配，而只断
       * `responsiveSider` 的话这条用例照绿。
       */
      expect(sider?.className).toContain('responsiveSider');
      expect(sider?.className).toContain('ant-layout-sider');
      expect(sider?.getAttribute('data-collapsed')).toBe(String(collapsed));
    }
  });
});
