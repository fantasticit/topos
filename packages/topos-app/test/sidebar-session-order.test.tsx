/**
 * **任务列表：新的在最上面。**
 *
 * ## 这不只是顺序问题
 *
 * 列表只显示前 `SESSION_LIST_LIMIT` 条（其余折进「显示全部」）。上游是按时间**正序**
 * 追加的，于是 `slice(0, LIMIT)` 截下来的是**最旧的那几条**——刚建的任务根本不在
 * 列表里。用户看到的现象是"新建了一个任务，侧栏里找不着"，而那不是排序难看，
 * 是功能坏了。
 *
 * 所以两条断言分工：一条钉顺序，一条钉**截断留下的是哪一头**。只有前者的话，
 * 在 slice 之后再反转照样过——而那正是这个 bug 本身。
 *
 * ## 判据为什么是数组顺序而不是时间
 *
 * `UiSession` 上**没有时间字段**（只有 id / 相位 / 预览）。所以"新"这件事今天只能
 * 由上游的追加顺序表达。这一层因此只做一次反转，不自己编一个排序键——真要按时间
 * 排，得先让协议把时间带上来，那是另一件事。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { AppSidebar } from '@/AppSidebar.js';
import { SESSION_LIST_LIMIT } from '@/nav.js';
import { initialState, type UiSession } from '@/app-state.js';

afterEach(cleanup);

/** 上游给的形态：**按时间正序**，`s0` 最旧、最后一个最新。 */
function sessions(count: number): UiSession[] {
  return Array.from({ length: count }, (_, index) => ({
    sessionId: `s${String(index)}`,
    workspaceId: 'ws',
    phase: 'idle',
    pendingRequests: [],
    preview: `任务 ${String(index)}`,
  })) as UiSession[];
}

function renderWith(count: number) {
  return render(
    <AppSidebar
      state={{ ...initialState(), workspaceId: 'ws', sessions: sessions(count) }}
      dispatch={() => undefined}
      workspaces={[{ id: 'ws', name: '测试' }]}
      onNew={() => undefined}
      onSelectWorkspace={() => undefined}
      onCreateWorkspace={() => undefined}
    />,
  );
}

function shownIds(view: ReturnType<typeof render>): string[] {
  return [...view.container.querySelectorAll('[data-session]')].map(
    (node) => node.getAttribute('data-session') ?? '',
  );
}

describe('侧栏的任务顺序', () => {
  it('最新的排在第一条', () => {
    const view = renderWith(3);

    expect(shownIds(view)[0]).toBe('s2');
    expect(shownIds(view)).toEqual(['s2', 's1', 's0']);
  });

  /**
   * **截断留下的必须是最新的那几条。** 这条与上一条不能合并：先截后反转同样能让
   * 「最新的排第一」成立，但列表里装的仍是最旧的一批。
   */
  it('超过上限时，留下的是最新的那一批，不是最旧的', () => {
    const view = renderWith(SESSION_LIST_LIMIT + 5);
    const ids = shownIds(view);

    expect(ids).toHaveLength(SESSION_LIST_LIMIT);
    // 最新那条（下标最大）必须在，最旧的 s0 必须不在。
    expect(ids[0]).toBe(`s${String(SESSION_LIST_LIMIT + 4)}`);
    expect(ids).not.toContain('s0');
  });
});
