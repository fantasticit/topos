/**
 * **侧栏折起来时，任务列表仍然够得着。**
 *
 * 折起之后那一栏只剩几枚图标：折栏、新建、资料库、插件。任务列表整段不渲染
 * （见 `AppSidebar` 里那段注释：折起时滚动区里什么都不画）——于是"我刚才那个任务
 * 在哪"这件事在折栏状态下**没有任何入口**，用户只能先把侧栏展开。
 *
 * 补一枚图标按钮，鼠标停上去把列表浮出来：折栏是为了省横向空间，不是为了少一个功能。
 *
 * ## 判据落在哪
 *
 * **按钮的存在与它只在折栏时出现**——展开时那一栏本来就有完整列表，再摆一枚
 * 图标只是重复。浮层的内容取同一份 `sessions`，所以只钉"浮出来之后列得出任务"，
 * 不重复钉排序（那由 `sidebar-session-order.test.tsx` 管）。
 *
 * 悬停用 `pointerEnter`：antd 的浮层认这个事件，而 `mouseOver` 在 jsdom 里不触发它。
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { initialState } from '@/app/composition/app-state.js';
import { PRIMARY_NAV } from '@/app/routing/nav.js';
import { AppSidebar } from '@/app/shell/AppSidebar.js';
import { type UiSession } from '@/features/conversation/model/session.js';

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

function renderSidebar(collapsed: boolean) {
  return render(
    <AppSidebar
      state={{
        ...initialState(),
        workspaceId: 'ws',
        sidebarCollapsed: collapsed,
        sessions: sessions(3),
      }}
      dispatch={() => undefined}
      workspaces={[{ id: 'ws', name: '测试' }]}
      onNew={() => undefined}
      onSelectWorkspace={() => undefined}
      onCreateWorkspace={() => undefined}
    />,
  );
}

describe('折起来的侧栏', () => {
  it('摆一枚任务列表的入口', () => {
    const view = renderSidebar(true);

    expect(view.container.querySelector('[data-collapsed-tasks]')).not.toBeNull();
  });

  it('插件入口与常规入口一样在悬停时显示即时名称提示', async () => {
    const user = userEvent.setup();
    const state = {
      ...initialState(),
      workspaceId: 'ws',
      sidebarCollapsed: true,
      sessions: sessions(3),
    };
    const view = render(
      <AppSidebar
        additionalNav={[{ id: 'fixture-planner', title: '计划管理', icon: <span> P </span> }]}
        state={state}
        dispatch={() => undefined}
        workspaces={[{ id: 'ws', name: '测试' }]}
      />,
    );

    await user.hover(view.container.querySelector('[data-nav-route="fixture-planner"]') as Element);

    expect(await screen.findByRole('tooltip', { name: '计划管理' })).toBeTruthy();
    expect(
      view.container.querySelector('[data-nav-group="plugins"]')?.getAttribute('data-collapsed'),
    ).toBe('true');
  });

  /** 展开时不摆：那一栏本来就有完整列表，再来一枚图标只是重复。 */
  it('展开时没有这枚入口', () => {
    const view = renderSidebar(false);

    expect(view.container.querySelector('[data-collapsed-tasks]')).toBeNull();
  });

  /**
   * **排在导航那两项之后**：资料库 / 插件是常驻的去处，这一枚是折栏才出现的补位。
   * 插在最前会把两个常驻项每次都往下推一格，而它们的位置本该是稳定的。
   */
  it('排在一级工作入口之后，不是抢在最前', () => {
    const view = renderSidebar(true);
    const order = [...view.container.querySelectorAll('[data-nav], [data-collapsed-tasks]')]
      .map((node) => node.getAttribute('data-nav') ?? 'tasks')
      // 「新建任务」那颗不在这一组里，它自己一格。
      .filter((one) => one !== 'new');

    /*
     * **不再抄一份一级导航的顺序**：这条用例问的只有一件事——那枚补位的在不在最后。
     * 抄下来的那份会在导航重排时红一次，而它红的地方与它要守的东西无关。
     */
    expect(order).toEqual([...PRIMARY_NAV, 'tasks']);
  });

  it('鼠标停上去，任务列在浮层里', async () => {
    const user = userEvent.setup();
    const view = renderSidebar(true);

    await user.hover(view.container.querySelector('[data-collapsed-tasks]') as Element);

    await waitFor(() => {
      const shown = [...document.querySelectorAll('[data-session]')];
      expect(shown.length).toBeGreaterThan(0);
    });
  });

  it('点击任务入口也能打开，选择会话后浮层立即关闭', async () => {
    const user = userEvent.setup();
    const dispatch = vi.fn();
    const view = render(
      <AppSidebar
        state={{
          ...initialState(),
          workspaceId: 'ws',
          sidebarCollapsed: true,
          sessions: sessions(3),
        }}
        dispatch={dispatch}
        workspaces={[{ id: 'ws', name: '测试' }]}
      />,
    );

    await user.click(view.container.querySelector('[data-collapsed-tasks]') as Element);
    await waitFor(() => {
      expect(document.querySelector('[data-collapsed-task-list]')).not.toBeNull();
    });

    await user.click(document.querySelector('[data-session="s0"]') as Element);
    expect(dispatch).toHaveBeenCalledWith({ type: 'select-session', sessionId: 's0' });
    await waitFor(() => {
      expect(document.querySelector('[data-collapsed-task-list]')).toBeNull();
    });
  });
});

describe('展开侧栏的任务清单', () => {
  it('标题按钮可收起和重新展开任务', async () => {
    const user = userEvent.setup();
    const view = renderSidebar(false);
    const toggle = view.container.querySelector('[data-task-section-toggle]') as HTMLElement;

    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(view.container.querySelectorAll('[data-session]')).toHaveLength(3);

    await user.click(toggle);

    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(view.container.querySelectorAll('[data-session]')).toHaveLength(0);

    await user.click(toggle);

    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(view.container.querySelectorAll('[data-session]')).toHaveLength(3);
  });
});
