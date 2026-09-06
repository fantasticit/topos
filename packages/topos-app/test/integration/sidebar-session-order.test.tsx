/**
 * **任务列表：新的在最上面。**
 *
 * ## 这不只是顺序问题
 *
 * 列表只显示前 `SESSION_LIST_LIMIT` 条（其余折进「显示全部」），所以排序错了不只是
 * 难看：`slice(0, LIMIT)` 截下来的会是**最旧的那几条**，刚建的任务根本不在列表里。
 * 用户看到的现象是"新建了一个任务，侧栏里找不着"。
 *
 * 所以断言分工：一条钉顺序，一条钉**截断留下的是哪一头**。只有前者的话，
 * 在 slice 之后再排照样过——而那正是这个 bug 本身。
 *
 * ## 判据为什么从"数组顺序"改成了时间
 *
 * 从前 `UiSession` 上没有时间字段，"新"只能由上游的追加顺序表达，这一层做一次反转。
 * 而上游的顺序是「内存里那些按创建先后、盘上恢复的那些按 id 字典序」——id 是随机
 * uuid。于是任何一次全量重列（归档就会触发）都会把顺序打乱，用户实测到的是
 * **归档一个旧任务之后，新任务掉到了列表最下面**。
 *
 * 现在时刻由后台服务带上来（`HostSession.createdAt`），排序按它。旧版后台一条时刻
 * 都不带的情形仍退回反转——那条降级路径也在下面钉着。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { initialState } from '@/app/composition/app-state.js';
import { SESSION_LIST_LIMIT } from '@/app/routing/nav.js';
import { AppSidebar } from '@/app/shell/AppSidebar.js';
import { type UiSession } from '@/features/conversation/model/session.js';

afterEach(cleanup);

/** 造一条任务。`at` 缺席即"后台没带时刻"。 */
function session(id: string, at?: number): UiSession {
  return {
    sessionId: id,
    workspaceId: 'ws',
    phase: 'idle',
    pendingRequests: [],
    preview: `任务 ${id}`,
    ...(at === undefined ? {} : { createdAt: at }),
  } as UiSession;
}

/** 上游给的形态：**按时间正序**，`s0` 最旧、最后一个最新。 */
function sessions(count: number): UiSession[] {
  return Array.from({ length: count }, (_, index) => session(`s${String(index)}`));
}

function renderSessions(list: readonly UiSession[]) {
  return render(
    <AppSidebar
      state={{ ...initialState(), workspaceId: 'ws', sessions: list }}
      dispatch={() => undefined}
      workspaces={[{ id: 'ws', name: '测试' }]}
      onNew={() => undefined}
      onSelectWorkspace={() => undefined}
      onCreateWorkspace={() => undefined}
    />,
  );
}

function renderWith(count: number) {
  return renderSessions(sessions(count));
}

function shownIds(view: ReturnType<typeof render>): string[] {
  return [...view.container.querySelectorAll('[data-session]')].map(
    (node) => node.getAttribute('data-session') ?? '',
  );
}

describe('侧栏的任务顺序', () => {
  /**
   * **这一条钉的就是用户报的那个 bug。**
   *
   * 归档之后界面会拿后台重列的那一份整份换掉，而那一份里"盘上恢复的"按 id 字典序
   * 排在后面。带上时刻之前，屏幕上就是：刚建的任务掉到了最下面。
   */
  it('按创建时刻排，而不是后台给的数组顺序', () => {
    // 后台给的顺序：一条刚建的排在最前，两条历史会话按 id 字典序跟在后面。
    const view = renderSessions([
      session('新建的', 3_000),
      session('a-去年的', 1_000),
      session('b-上周的', 2_000),
    ]);

    expect(shownIds(view)).toEqual(['新建的', 'b-上周的', 'a-去年的']);
  });

  /** 本地刚建、后台还没列回来的那条没有时刻——它就是最新的，不该沉底。 */
  it('还没拿到时刻的那条排在最前面', () => {
    const view = renderSessions([session('有时刻的', 1_000), session('刚建的')]);

    expect(shownIds(view)[0]).toBe('刚建的');
  });

  /**
   * **降级路径**：连着一个不带时刻的旧后台服务时，仍按上游的追加顺序反转。
   * 少了这条，一次版本不一致会让整份列表倒过来，而没有任何东西会报错。
   */
  it('一条时刻都没有时，退回「上游追加顺序的反转」', () => {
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
