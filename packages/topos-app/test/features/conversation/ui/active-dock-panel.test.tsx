/**
 * 活跃条目浮坞**面板本体**的用例。数据层（`activeDockItemsOf`）已经在
 * `active-dock.test.ts` 里钉住，这里只管：空则不渲染、切会话不残留、点击导航、
 * 窄窗口折叠成徽章、不摆卡片正文/耗时/进度。
 *
 * 见 `openspec/changes/topos-active-dock/specs/topos-desktop/spec.md` 与
 * `design.md` D3/D4。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { ActiveDock } from '@/features/conversation/ui/activity/ActiveDock.js';
import { assigneeToneOf } from '@/shared/lib/agent-identity.js';
import { processState } from '@/shared/lib/process-names.js';
import type { WorkItemView } from '@topos/plugin-work/wire';

const WIDE_VIEWPORT = 1600;
const NARROW_VIEWPORT = 800;

function setViewportWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: width });
}

beforeEach(() => {
  setViewportWidth(WIDE_VIEWPORT);
});

afterEach(() => {
  cleanup();
});

const runningTask: GuiRow = {
  id: 'task-1',
  kind: 'task',
  seq: 1,
  frozen: false,
  preview: '注册插件',
  status: 'in_progress',
};

const blockedTask: GuiRow = {
  id: 'task-2',
  kind: 'task',
  seq: 2,
  frozen: false,
  preview: '接入审批',
  status: 'blocked',
};

const doneTask: GuiRow = {
  id: 'task-3',
  kind: 'task',
  seq: 3,
  frozen: true,
  preview: '写文档',
  status: 'completed',
};

const runningSubagent: GuiRow = {
  id: 'sub-1',
  kind: 'subagent',
  seq: 4,
  frozen: false,
  name: 'researcher',
  preview: '查端点',
  status: 'running',
};

describe('活跃条目浮坞：空则不渲染', () => {
  it('没有活跃条目时 DOM 里没有面板节点，也没有徽章', () => {
    render(<ActiveDock rows={[doneTask]} />);
    expect(document.querySelector('[data-active-dock]')).toBeNull();
    expect(document.querySelector('[data-active-dock-badge]')).toBeNull();
  });

  it('rows 为空数组时同样不渲染', () => {
    render(<ActiveDock rows={[]} />);
    expect(document.querySelector('[data-active-dock]')).toBeNull();
  });
});

describe('活跃条目浮坞：切会话不残留', () => {
  it('A 会话两条活跃条目，切到 B 会话（无活跃条目）后面板消失', () => {
    const { rerender } = render(<ActiveDock rows={[runningTask, blockedTask]} />);
    expect(document.querySelectorAll('[data-active-dock-list] [data-dock-row]')).toHaveLength(2);
    rerender(<ActiveDock rows={[doneTask]} />);
    expect(document.querySelector('[data-active-dock]')).toBeNull();
    expect(document.querySelectorAll('[data-dock-row]')).toHaveLength(0);
  });
});

describe('活跃条目浮坞：点击导航', () => {
  it('点一行调用目标的 scrollIntoView，且参数为 block: center', () => {
    const target = document.createElement('div');
    target.setAttribute('data-dock-target', 'task-1');
    document.body.appendChild(target);
    const scrollIntoView = vi.fn();
    target.scrollIntoView = scrollIntoView;

    render(<ActiveDock rows={[runningTask]} />);
    fireEvent.click(document.querySelector('[data-dock-row="task-1"]') as HTMLElement);

    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' });

    target.remove();
  });

  it('目标不在 DOM 里时点击不抛错、不发生滚动', async () => {
    /*
     * **不能只靠 `expect(() => {...}).not.toThrow()`**：React 19 的事件分发把
     * 处理函数里的同步异常改成经 `queueMicrotask` 重新抛出（模拟浏览器的
     * `reportError`），jsdom 因此把它变成一个**异步**的 `window` `error` 事件——
     * `fireEvent.click` 本身不会同步抛出，`not.toThrow()` 单独用测不出这条回归
     * （手工变异检验实测过：删掉 `target === null` 的早退，这条断言原样通过，
     * 只有进程退出码变红）。改用监听 `window` 的 `error` 事件并等一轮微任务，
     * 把断言钉在"这次点击没有产生任何未捕获异常"这条真正要守住的行为上。
     */
    const onWindowError = vi.fn();
    window.addEventListener('error', onWindowError);
    render(<ActiveDock rows={[runningTask]} />);
    expect(() => {
      fireEvent.click(document.querySelector('[data-dock-row="task-1"]') as HTMLElement);
    }).not.toThrow();
    // 与实现里那条异常改道的机制对齐：`queueMicrotask` 排的任务，一次微任务
    // 队列 flush（`await Promise.resolve()`）就轮到，不是猜时间的定长 sleep。
    await Promise.resolve();
    window.removeEventListener('error', onWindowError);
    expect(onWindowError).not.toHaveBeenCalled();
  });

  /*
   * **哨兵，不是区分力断言**：当前实现里没有任何一行代码会主动画出
   * `data-task-list` / `data-team-board` / `data-member-roster` /
   * `data-board-entries` 这几个标记，所以任何"不特意新增它们"的实现都会让这条
   * 用例绿——手工变异检验对这条没有一处能杀。留着是为了防将来有人把 `TaskListCard`
   * / `TeamBoard` 整块搬进面板（design.md D4 明确禁止的"第二份渲染"），
   * 那时它才会真正红。不要把它算进这次改动的变异检验成绩里。
   */
  it('面板内不出现卡片正文——没有工作项树、团队名册、黑板的标记', () => {
    render(<ActiveDock rows={[runningTask, runningSubagent]} />);
    const panel = document.querySelector('[data-active-dock]');
    expect(panel).not.toBeNull();
    expect(panel?.querySelector('[data-task-list]')).toBeNull();
    expect(panel?.querySelector('[data-team-board]')).toBeNull();
    expect(panel?.querySelector('[data-member-roster]')).toBeNull();
    expect(panel?.querySelector('[data-board-entries]')).toBeNull();
  });
});

describe('活跃条目浮坞：布局与折叠', () => {
  it('宽窗口下以展开面板呈现，而不是徽章', () => {
    setViewportWidth(WIDE_VIEWPORT);
    render(<ActiveDock rows={[runningTask]} />);
    expect(document.querySelector('[data-active-dock]')).not.toBeNull();
    expect(document.querySelector('[data-active-dock-badge]')).toBeNull();
  });

  it('窄于断点时折叠成徽章，且徽章上是活跃条目数', () => {
    setViewportWidth(NARROW_VIEWPORT);
    render(<ActiveDock rows={[runningTask, blockedTask, runningSubagent]} />);
    const badge = document.querySelector('[data-active-dock-badge]');
    expect(badge).not.toBeNull();
    expect(badge?.querySelector('[data-active-dock-count]')?.textContent).toBe('3');
    expect(document.querySelector('[data-active-dock-list]')).toBeNull();
  });

  it('点开徽章后展开面板', () => {
    setViewportWidth(NARROW_VIEWPORT);
    render(<ActiveDock rows={[runningTask]} />);
    fireEvent.click(document.querySelector('[data-active-dock-badge]') as HTMLElement);
    expect(document.querySelector('[data-active-dock-list]')).not.toBeNull();
  });

  /*
   * **review finding**：此前 `test/` 目录里对 `resize` 事件零命中——所有断点用例
   * 都只在 `beforeEach`/用例开头改 `window.innerWidth`（只喂给 `useState` 的惰性
   * 初始值），从没真正 `dispatchEvent(new Event('resize'))` 过。把
   * `useIsNarrowViewport` 里整个 `useEffect`（含它的清理函数）删掉，这几个用例
   * 原样全绿——说明窗口**已经打开之后**变宽变窄，面板会不会跟着变形，此前完全
   * 没有测到。这条直接驱动一次真实的 `resize`。
   */
  it('面板挂载之后收窄视口并 resize，展开面板会实时变成徽章', () => {
    setViewportWidth(WIDE_VIEWPORT);
    render(<ActiveDock rows={[runningTask]} />);
    expect(document.querySelector('[data-active-dock]')).not.toBeNull();

    setViewportWidth(NARROW_VIEWPORT);
    fireEvent(window, new Event('resize'));

    expect(document.querySelector('[data-active-dock-badge]')).not.toBeNull();
    expect(document.querySelector('[data-active-dock-list]')).toBeNull();
  });

  it('卸载之后再 resize 不抛错——监听器确实解绑了', () => {
    setViewportWidth(WIDE_VIEWPORT);
    const { unmount } = render(<ActiveDock rows={[runningTask]} />);
    unmount();
    expect(() => {
      setViewportWidth(NARROW_VIEWPORT);
      fireEvent(window, new Event('resize'));
    }).not.toThrow();
  });

  /*
   * **review finding 4**：此前"用户点开过面板"这份展开状态只在活跃条目**清空到
   * 零**的那一刻才收回去。会话 A（两条活跃条目，已展开）直接切到会话 B（三条
   * 完全不同的条目，同样窄），中间没有经过"零条"这一帧，展开状态原样带过去——
   * 用户在新会话里还没点，面板却已经是展开的。组件拿不到 `sessionId`，只能靠
   * "这一次的活跃条目集合与上一次有没有交集"这条启发式判断"像不像换了一段"。
   */
  it('两条完全不重合的活跃集合替换（模拟切会话），展开状态收回去', () => {
    setViewportWidth(NARROW_VIEWPORT);
    const { rerender } = render(<ActiveDock rows={[runningTask, blockedTask]} />);
    fireEvent.click(document.querySelector('[data-active-dock-badge]') as HTMLElement);
    expect(document.querySelector('[data-active-dock-list]')).not.toBeNull();

    const otherSessionTask: GuiRow = {
      id: 'task-other',
      kind: 'task',
      seq: 1,
      frozen: false,
      preview: '另一条会话的任务',
      status: 'in_progress',
    };
    rerender(<ActiveDock rows={[otherSessionTask]} />);

    expect(document.querySelector('[data-active-dock-badge]')).not.toBeNull();
    expect(document.querySelector('[data-active-dock-list]')).toBeNull();
  });

  it('活跃集合有交集的增量更新（同一段故事又多了一条），不打断已展开的面板', () => {
    setViewportWidth(NARROW_VIEWPORT);
    const { rerender } = render(<ActiveDock rows={[runningTask]} />);
    fireEvent.click(document.querySelector('[data-active-dock-badge]') as HTMLElement);
    expect(document.querySelector('[data-active-dock-list]')).not.toBeNull();

    // 同一条 runningTask 还在，旁边多了一条——这是"同一段故事的增量"，不是切会话。
    rerender(<ActiveDock rows={[runningTask, blockedTask]} />);

    expect(document.querySelector('[data-active-dock-list]')).not.toBeNull();
    expect(document.querySelector('[data-active-dock-badge]')).toBeNull();
  });
});

describe('活动面板嵌入任务监控', () => {
  it('内嵌形态不重复渲染悬浮面板的标题行', () => {
    render(<ActiveDock rows={[runningTask]} embedded />);
    expect(document.querySelector('[data-active-dock-head]')).toBeNull();
    expect(document.querySelector('[data-dock-heading]')).toBeNull();
    expect(document.querySelector('[data-active-dock-list]')).not.toBeNull();
  });

  it('内嵌形态仍显示工作项树的真实总进度', () => {
    const tree: readonly WorkItemView[] = [
      {
        id: 't1',
        title: '注册插件',
        status: 'in_progress',
        scope: 'session',
        assignee: 'self',
      },
      {
        id: 'work-2',
        title: '检查文档',
        status: 'done',
        scope: 'workspace',
        assignee: 'self',
        parentId: 't1',
      },
    ];
    render(<ActiveDock rows={[{ ...runningTask, id: 'task-t1' }]} tree={tree} embedded />);
    const progress = document.querySelector('[data-dock-progress]');
    expect(document.querySelector('[data-active-dock-head]')).not.toBeNull();
    expect(progress?.getAttribute('data-progress-done')).toBe('1');
    expect(progress?.getAttribute('data-progress-total')).toBe('2');
  });
});

describe('活跃条目浮坞：措辞与图标', () => {
  it('状态词与卡片同一份 processState，不新造措辞', () => {
    render(<ActiveDock rows={[blockedTask]} />);
    const row = document.querySelector('[data-dock-row="task-2"]');
    expect(row?.querySelector('[data-dock-row-status]')?.textContent).toBe(processState('blocked'));
  });

  /*
   * **哨兵，不是区分力断言**：当前实现根本没有耗时/进度相关代码可以改坏，
   * 任何不主动新增这类展示的实现都会让它绿——手工变异检验杀不死它。留着是为了
   * 防回归（design.md D5「不摆耗时、不摆进度」），真出现有人加了这类展示时，
   * 它才会红。不要把它算进这次改动的变异检验成绩里。
   */
  it('面板上不出现耗时或进度信息', () => {
    render(<ActiveDock rows={[runningTask]} />);
    const panel = document.querySelector('[data-active-dock]');
    expect(panel?.textContent?.includes('ms')).toBe(false);
    expect(panel?.querySelector('[data-dock-row-progress]')).toBeNull();
    expect(panel?.querySelector('[data-dock-row-duration]')).toBeNull();
  });

  it('后台作业的任务带一枚徽章，色调走 assigneeToneOf', () => {
    /*
     * **不断言徽章上的文案**（CLAUDE.md 禁止断言文案：措辞一改，这条用例就会
     * 无理由地红）。措辞本身的"两处必须一致"由
     * `test/active-dock-assignee-wording.test.tsx`（对拍 `TaskListCard` 与
     * `ActiveDock`）钉住，这里只断言"确实渲染了一枚徽章，且色调是
     * `assigneeToneOf` 算出来的那一档"——这才是这条用例该守住的行为。
     */
    render(<ActiveDock rows={[{ ...runningTask, assignee: 'job' }]} />);
    const row = document.querySelector('[data-dock-row="task-1"]');
    const badge = row?.querySelector('[data-dock-row-badge]');
    expect(badge).not.toBeNull();
    expect(badge?.getAttribute('data-tone')).toBe(assigneeToneOf('job'));
  });

  it('不是后台作业的任务不带这枚标识', () => {
    render(<ActiveDock rows={[runningTask]} />);
    const row = document.querySelector('[data-dock-row="task-1"]');
    expect(row?.querySelector('[data-dock-row-badge]')).toBeNull();
  });

  /*
   * **review finding 3**：此前这里只对 `assignee === 'job'` 出徽章，
   * `TaskListCard.tsx` 对任何非 `self` 都出。`assignee: 'user'`——正等着用户本人
   * 动手的那一条——在面板上因此和普通清单项长得一模一样，而"这条在等你"正是
   * 这块面板最该喊出来的一条。现在两处走同一个 `assigneeLabelOf`。
   */
  it('assignee 为 user（等着用户动手）的任务同样带一枚徽章', () => {
    render(<ActiveDock rows={[{ ...runningTask, assignee: 'user' }]} />);
    const row = document.querySelector('[data-dock-row="task-1"]');
    const badge = row?.querySelector('[data-dock-row-badge]');
    expect(badge).not.toBeNull();
    expect(badge?.getAttribute('data-tone')).toBe(assigneeToneOf('user'));
  });

  it('assignee 为 self（缺省）不出徽章——处处标一遍等于处处没标', () => {
    render(<ActiveDock rows={[{ ...runningTask, assignee: 'self' }]} />);
    const row = document.querySelector('[data-dock-row="task-1"]');
    expect(row?.querySelector('[data-dock-row-badge]')).toBeNull();
  });
});

it('工作区基线不进入无关对话，切换后迟到的树更新也不重新显示', () => {
  const item = {
    id: '1',
    title: '本会话任务',
    scope: 'workspace',
    assignee: 'self',
    status: 'blocked',
  } as const;
  const unrelated = { ...item, id: 'other', title: '其他会话任务' };
  const view = render(<ActiveDock rows={[runningTask]} tree={[item, unrelated]} />);
  expect(view.container.querySelectorAll('[data-dock-row]')).toHaveLength(1);
  view.rerender(<ActiveDock rows={[]} tree={[item, unrelated]} />);
  expect(view.container.querySelector('[data-active-dock]')).toBeNull();
  view.rerender(<ActiveDock rows={[]} tree={[{ ...item, status: 'in_progress' }, unrelated]} />);
  expect(view.container.querySelector('[data-active-dock]')).toBeNull();
});
