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

  /**
   * **切换规则落在样式表里，判据也得落在那儿。**
   *
   * jsdom 不做层叠、也没有真实指针：在这里断言"此刻谁可见"只能断出假绿
   * （实测变异——两层换成同一个类、产品标志整层藏掉，断 DOM 的用例全绿）。
   * 所以这一条读的是**规则在不在**，与 `turn-state-style.test.ts` 同一口径；
   * 观感由实机截图说。
   */
  it('样式表里：收起才摆标志，指上去换成展开图标', () => {
    const sheet = readFileSync(
      path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        '../../../src/shared/ui/sidebar.module.css',
      ),
      'utf8',
    ).replace(/\/\*[\s\S]*?\*\//g, '');

    // 收起态才把标志摆出来（展开态那一格归左边的 lockup）。
    expect(sheet).toMatch(
      /\.sider\[data-collapsed='true'\][^{]*\.toggleMark\s*\{[^}]*opacity:\s*1/,
    );
    // 指上去或键盘停上去：标志让位、展开图标现身。两档都要有。
    expect(sheet).toMatch(/:hover\s+\.togglePanel|:hover[^{]*\.togglePanel/);
    expect(sheet).toMatch(/:focus-visible[^{]*\.togglePanel/);
    expect(sheet).toMatch(/:hover[^{]*\.toggleMark/);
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
});
