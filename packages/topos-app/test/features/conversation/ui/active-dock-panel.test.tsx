/**
 * 活动面板**面板本体**的用例。数据层（`activeDockViewOf`）由
 * `model/activity/active-dock.test.ts` 钉住，这里只管：空则不渲染、切会话不残留、点击导航、
 * 窄窗口折叠成徽章、内嵌形态、徽章色调按闭集状态查表。
 *
 * 行来自中性合成 owner 的活动描述符（硬切 C4 之后平台不认识任何具体插件）。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { ActiveDock } from '@/features/conversation/ui/activity/ActiveDock.js';
import { markToneOf } from '@/features/conversation/ui/transcript/PresentationItems.js';

import { activityRows, fixtureAnchorOf } from '../../../fixtures/plugin-activity.js';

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

/** 一位还在跑的团队成员：过渡期那一类行。 */
const runningMember: GuiRow = {
  id: 'member::侦查手::m1',
  kind: 'member',
  seq: 40,
  frozen: false,
  name: '侦查手',
  expert: 'researcher',
  status: 'running',
};

const running = activityRows([{ key: 'a', status: 'running' }]);
const runningAndBlocked = activityRows([
  { key: 'a', status: 'running' },
  { key: 'b', status: 'blocked' },
]);
const settled = activityRows([{ key: 'z', status: 'done' }]);

function rowSelector(key: string): string {
  return `[data-dock-row="${fixtureAnchorOf(key)}"]`;
}

describe('活动面板：空则不渲染', () => {
  it('只剩终态条目时 DOM 里没有面板节点，也没有徽章', () => {
    render(<ActiveDock rows={settled} />);
    expect(document.querySelector('[data-active-dock]')).toBeNull();
    expect(document.querySelector('[data-active-dock-badge]')).toBeNull();
  });

  it('rows 为空数组时同样不渲染', () => {
    render(<ActiveDock rows={[]} />);
    expect(document.querySelector('[data-active-dock]')).toBeNull();
  });
});

describe('活动面板：切会话不残留', () => {
  it('A 会话两条活跃条目，切到 B 会话（只有终态条目）后面板消失', () => {
    const { rerender } = render(<ActiveDock rows={runningAndBlocked} />);
    expect(document.querySelectorAll('[data-active-dock-list] [data-dock-row]')).toHaveLength(2);
    rerender(<ActiveDock rows={settled} />);
    expect(document.querySelector('[data-active-dock]')).toBeNull();
    expect(document.querySelectorAll('[data-dock-row]')).toHaveLength(0);
  });
});

describe('活动面板：点击导航', () => {
  it('点一行调用目标的 scrollIntoView，且参数为 block: center', () => {
    const target = document.createElement('div');
    target.setAttribute('data-dock-target', fixtureAnchorOf('a'));
    document.body.appendChild(target);
    const scrollIntoView = vi.fn();
    target.scrollIntoView = scrollIntoView;

    render(<ActiveDock rows={running} />);
    fireEvent.click(document.querySelector(rowSelector('a')) as HTMLElement);

    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' });

    target.remove();
  });

  it('目标不在 DOM 里时点击不抛错、不发生滚动，并给出看得见的反馈', async () => {
    /*
     * React 19 把处理函数里的同步异常改成经 `queueMicrotask` 重新抛出，jsdom 因此把它变成
     * 一个异步的 `window` `error` 事件——`not.toThrow()` 单独用测不出回归。监听 `error`
     * 并等一轮微任务（不是定长 sleep）。
     */
    const onWindowError = vi.fn();
    window.addEventListener('error', onWindowError);
    render(<ActiveDock rows={running} />);
    expect(() => {
      fireEvent.click(document.querySelector(rowSelector('a')) as HTMLElement);
    }).not.toThrow();
    await Promise.resolve();
    window.removeEventListener('error', onWindowError);
    expect(onWindowError).not.toHaveBeenCalled();
    expect(document.querySelector('[data-dock-row-missing]')).not.toBeNull();
  });

  it('面板内不出现卡片正文——没有清单、团队名册、黑板的标记', () => {
    render(<ActiveDock rows={[...running, runningMember]} />);
    const panel = document.querySelector('[data-active-dock]');
    expect(panel).not.toBeNull();
    expect(panel?.querySelector('[data-presentation-item]')).toBeNull();
    expect(panel?.querySelector('[data-team-board]')).toBeNull();
    expect(panel?.querySelector('[data-member-roster]')).toBeNull();
    expect(panel?.querySelector('[data-board-entries]')).toBeNull();
  });
});

describe('活动面板：布局与折叠', () => {
  it('宽窗口下以展开面板呈现，而不是徽章', () => {
    render(<ActiveDock rows={running} />);
    expect(document.querySelector('[data-active-dock]')).not.toBeNull();
    expect(document.querySelector('[data-active-dock-badge]')).toBeNull();
  });

  it('窄于断点时折叠成徽章，且徽章上是活跃条目数', () => {
    setViewportWidth(NARROW_VIEWPORT);
    render(<ActiveDock rows={[...runningAndBlocked, runningMember]} />);
    const badge = document.querySelector('[data-active-dock-badge]');
    expect(badge).not.toBeNull();
    expect(badge?.querySelector('[data-active-dock-count]')?.textContent).toBe('3');
    expect(document.querySelector('[data-active-dock-list]')).toBeNull();
  });

  it('点开徽章后展开面板', () => {
    setViewportWidth(NARROW_VIEWPORT);
    render(<ActiveDock rows={running} />);
    fireEvent.click(document.querySelector('[data-active-dock-badge]') as HTMLElement);
    expect(document.querySelector('[data-active-dock-list]')).not.toBeNull();
  });

  it('面板挂载之后收窄视口并 resize，展开面板会实时变成徽章', () => {
    render(<ActiveDock rows={running} />);
    expect(document.querySelector('[data-active-dock]')).not.toBeNull();

    setViewportWidth(NARROW_VIEWPORT);
    fireEvent(window, new Event('resize'));

    expect(document.querySelector('[data-active-dock-badge]')).not.toBeNull();
    expect(document.querySelector('[data-active-dock-list]')).toBeNull();
  });

  it('卸载之后再 resize 不抛错——监听器确实解绑了', () => {
    const { unmount } = render(<ActiveDock rows={running} />);
    unmount();
    expect(() => {
      setViewportWidth(NARROW_VIEWPORT);
      fireEvent(window, new Event('resize'));
    }).not.toThrow();
  });

  /*
   * 组件拿不到 `sessionId`，只能靠「这一次的活跃条目集合与上一次有没有交集」判断像不像
   * 换了一段：一条都不重合即收回展开状态。
   */
  it('两条完全不重合的活跃集合替换（模拟切会话），展开状态收回去', () => {
    setViewportWidth(NARROW_VIEWPORT);
    const { rerender } = render(<ActiveDock rows={runningAndBlocked} />);
    fireEvent.click(document.querySelector('[data-active-dock-badge]') as HTMLElement);
    expect(document.querySelector('[data-active-dock-list]')).not.toBeNull();

    rerender(<ActiveDock rows={activityRows([{ key: 'other', status: 'running' }])} />);

    expect(document.querySelector('[data-active-dock-badge]')).not.toBeNull();
    expect(document.querySelector('[data-active-dock-list]')).toBeNull();
  });

  it('活跃集合有交集的增量更新，不打断已展开的面板', () => {
    setViewportWidth(NARROW_VIEWPORT);
    const { rerender } = render(<ActiveDock rows={running} />);
    fireEvent.click(document.querySelector('[data-active-dock-badge]') as HTMLElement);
    expect(document.querySelector('[data-active-dock-list]')).not.toBeNull();

    rerender(<ActiveDock rows={runningAndBlocked} />);

    expect(document.querySelector('[data-active-dock-list]')).not.toBeNull();
    expect(document.querySelector('[data-active-dock-badge]')).toBeNull();
  });
});

describe('活动面板嵌入任务监控', () => {
  it('内嵌形态不重复渲染悬浮面板的标题行；没有可数的进度时连抬头都不摆', () => {
    render(<ActiveDock rows={activityRows([{ key: 'a' }])} embedded />);
    expect(document.querySelector('[data-active-dock-head]')).toBeNull();
    expect(document.querySelector('[data-dock-heading]')).toBeNull();
    expect(document.querySelector('[data-active-dock-list]')).not.toBeNull();
  });

  it('内嵌形态仍显示活动条目的总进度，已收尾的条目计进分子', () => {
    const rows = activityRows([
      { key: 'a', status: 'running' },
      { key: 'b', status: 'done' },
    ]);
    render(<ActiveDock rows={rows} embedded />);
    const progress = document.querySelector('[data-dock-progress]');
    expect(document.querySelector('[data-dock-heading]')).toBeNull();
    expect(progress?.getAttribute('data-progress-done')).toBe('1');
    expect(progress?.getAttribute('data-progress-total')).toBe('2');
  });
});

describe('活动面板：徽章与进度格', () => {
  it.each(['running', 'pending', 'blocked'])('status=%s 的徽章色调按闭集查表', (status) => {
    render(<ActiveDock rows={activityRows([{ key: 'a', status }])} />);
    const badge = document.querySelector(`${rowSelector('a')} [data-dock-row-status]`);
    expect(badge?.getAttribute('data-tone')).toBe(markToneOf(status as 'running'));
  });

  it('没有状态也没有状态词时不画徽章', () => {
    render(<ActiveDock rows={activityRows([{ key: 'a' }])} />);
    expect(document.querySelector(rowSelector('a'))).not.toBeNull();
    expect(document.querySelector('[data-dock-row-status]')).toBeNull();
  });

  it('描述符带合法进度时行上摆进度格，不带时不摆', () => {
    render(
      <ActiveDock
        rows={activityRows([
          { key: 'a', status: 'running', progress: { done: 3, total: 7 } },
          { key: 'b', status: 'running' },
        ])}
      />,
    );
    expect(document.querySelector(`${rowSelector('a')} [data-dock-row-progress]`)).not.toBeNull();
    expect(document.querySelector(`${rowSelector('b')} [data-dock-row-progress]`)).toBeNull();
  });
});

describe('活动行的执行者徽章（U7 tags，design §23.9）', () => {
  it('类别词后跟至多两枚标签，各自色调；与类别词同字的那一枚省掉', () => {
    const { container } = render(
      <ActiveDock
        rows={activityRows([
          {
            key: 'job',
            status: 'running',
            kindLabel: '工作项',
            tags: [{ label: '后台作业', tone: 'teal' }, { label: '工作项' }],
          },
        ])}
        embedded
      />,
    );

    expect(
      [...container.querySelectorAll('[data-dock-row-badge]')].map((node) => [
        node.textContent,
        node.getAttribute('data-tone'),
      ]),
    ).toEqual([['后台作业', 'teal']]);
  });
});
