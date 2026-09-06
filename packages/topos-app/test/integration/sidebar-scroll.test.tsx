/**
 * **侧栏只有中间那段滚，两头钉住。**
 *
 * 此前 `.sider` 自己 `overflow: auto`——任务一多，整栏跟着滚：折栏按钮、搜索、
 * 「新建任务」、资料库、插件全都滚出视野，底部的「设置」也一样。那几样是导航，
 * 导航滚走等于用户得先滚回去才能换个地方。
 *
 * 于是三段：**插件以上钉住 → 任务与空间滚 → 设置以下钉住**。
 *
 * 两条断言分工明确，缺一条都拦不住复发：
 *
 *  1. **结构**：任务行在滚动区里，而导航与页脚在它外面。这一条与实现细节无关，
 *     换个类名、换套样式表都还成立。
 *  2. **样式**：`.sider` 不许再有 `overflow: auto`，滚动区必须自己有。
 *     只有第 1 条的话，把 `overflow` 留在外层照样过——而那正是这个 bug 本身。
 *     CSS Module 在 jsdom 里不落到计算样式上（类名是代理对象，样式表没加载），
 *     所以这一条只能从源码那一侧读。
 */
import { cleanup, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { initialState } from '@/app/composition/app-state.js';
import { AppSidebar } from '@/app/shell/AppSidebar.js';
import { type UiSession } from '@/features/conversation/model/session.js';

const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');

afterEach(cleanup);

function sessions(count: number): UiSession[] {
  return Array.from({ length: count }, (_, index) => ({
    sessionId: `s${String(index)}`,
    workspaceId: 'ws',
    phase: 'idle',
    pendingRequests: [],
    preview: `任务 ${String(index)}`,
  })) as UiSession[];
}

function renderSidebar() {
  return render(
    <AppSidebar
      state={{ ...initialState(), workspaceId: 'ws', sessions: sessions(40) }}
      dispatch={() => undefined}
      workspaces={[{ id: 'ws', name: '测试' }]}
      onNew={() => undefined}
      onSelectWorkspace={() => undefined}
      onCreateWorkspace={() => undefined}
    />,
  );
}

describe('侧栏的滚动范围', () => {
  it('任务行落在滚动区里', () => {
    const view = renderSidebar();
    const scroll = view.container.querySelector('[data-sidebar-scroll]');

    expect(scroll).not.toBeNull();
    // 不绑具体 id：列表按「新的在前」排并截断（`AppSidebar` 那段），钉死 `s0`
    // 等于顺带钉住了排序，而这条用例问的是"任务行在不在滚动区里"。
    expect(scroll?.querySelector('[data-session]')).not.toBeNull();
  });

  it('导航（资料库 / 插件）在滚动区之外——它们不该被任务列表挤走', () => {
    const view = renderSidebar();
    const scroll = view.container.querySelector('[data-sidebar-scroll]');
    // 「插件」那一项的导航 id 是 `catalog`（见 `NAV_LABELS`），不是路由名。
    const plugins = view.container.querySelector('[data-nav="catalog"]');

    expect(plugins).not.toBeNull();
    expect(scroll?.contains(plugins as Node)).toBe(false);
  });

  it('页脚（设置）在滚动区之外', () => {
    const view = renderSidebar();
    const scroll = view.container.querySelector('[data-sidebar-scroll]');
    const settings = view.container.querySelector('[data-open-settings]');

    expect(settings).not.toBeNull();
    expect(scroll?.contains(settings as Node)).toBe(false);
  });
});

describe('滚动条挂在哪', () => {
  const css = readFileSync(path.join(srcDir, 'shared/ui/sidebar.module.css'), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  );

  function blockOf(selector: string): string {
    const at = css.indexOf(selector);
    return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
  }

  it('整栏不再自己滚', () => {
    expect(blockOf('.sider {')).not.toMatch(/overflow(-y)?:\s*(auto|scroll)/);
  });

  it('滚动区自己滚，且允许收缩（缺 min-height 的 flex 子项撑不出滚动条）', () => {
    const block = blockOf('.scroll {');

    expect(block).toMatch(/overflow-y:\s*auto/);
    expect(block).toMatch(/min-height:\s*0/);
  });
});
