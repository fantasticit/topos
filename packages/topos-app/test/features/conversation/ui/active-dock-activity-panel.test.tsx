/**
 * **活动面板本体**：进度那一格、依赖那一格、以及"这条会话没见过的项"在面板上有一行。
 *
 * 判据一律落在 `data-*` 与结构上，不断言文案、不断言样式（CLAUDE.md；措辞一改就红的
 * 用例是噪音，`topos/no-presentation-assertion` 机检着这条）。
 *
 * 面板的老行为（空则不渲染、切会话不残留、点击导航、窄窗口折叠）在
 * `active-dock-panel.test.tsx` 里，那份一个字都没动。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { ActiveDock } from '@/features/conversation/ui/activity/ActiveDock.js';
import type { WorkItemView } from '@topos/plugin-work/wire';

const WIDE_VIEWPORT = 1600;

function setViewportWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: width });
}

beforeEach(() => {
  setViewportWidth(WIDE_VIEWPORT);
});

afterEach(() => {
  cleanup();
});

function itemOf(overrides: Partial<WorkItemView> & { readonly id: string }): WorkItemView {
  return {
    title: `任务 ${overrides.id}`,
    status: 'pending',
    scope: 'session',
    assignee: 'self',
    ...overrides,
  };
}

const runningTask: GuiRow = {
  id: 'task-t1',
  kind: 'task',
  seq: 1,
  frozen: false,
  preview: '注册插件',
  status: 'in_progress',
};

function progressNode(): Element | null {
  return document.querySelector('[data-dock-progress]');
}

describe('活动面板：全局进度', () => {
  it('进度包含当前任务的关联子项，即使子项尚未建立转录行', () => {
    const tree = [
      itemOf({ id: 't1', status: 'in_progress' }),
      itemOf({ id: 'w-1', parentId: 't1', scope: 'workspace', status: 'done' }),
      itemOf({ id: 'w-2', parentId: 't1', scope: 'workspace', status: 'done' }),
      itemOf({ id: 'w-3', parentId: 't1', scope: 'workspace', status: 'pending' }),
    ];
    render(<ActiveDock rows={[runningTask]} tree={tree} />);
    expect([
      progressNode()?.getAttribute('data-progress-done'),
      progressNode()?.getAttribute('data-progress-total'),
    ]).toEqual(['2', '4']);
  });

  /**
   * 基线帧要等这一轮第一次碰工作项才发，在那之前树是空的。那时报一个 0/0 的进度条
   * 是在断言一件它答不上来的事。
   */
  it('树为空时不摆进度那一格，面板本身照常在', () => {
    render(<ActiveDock rows={[runningTask]} />);
    expect(document.querySelector('[data-active-dock]')).not.toBeNull();
    expect(progressNode()).toBeNull();
  });

  /*
   * **哨兵，不是区分力断言**：当前实现里没有任何一行代码会画出这几个标记，任何
   * "不特意新增它们"的实现都会让这条绿——手工变异检验对它一处都杀不掉。留着是为了
   * 钉住 D5 的两条裁决（不做「每位成员各自的 n/m」与「这位成员当前在做什么」，
   * 参考图那格「0 消息」空着），真有人补上这几格时它才会红。
   * **不要把它算进这次改动的变异检验成绩里。**
   */
  it('不出现按成员分的进度、也不出现累计消息计数', () => {
    const tree = [itemOf({ id: 'm1', status: 'in_progress', assignee: 'topos.team.member' })];
    render(<ActiveDock rows={[]} tree={tree} />);
    const panel = document.querySelector('[data-active-dock]');
    expect(panel?.querySelector('[data-dock-member-progress]')).toBeNull();
    expect(panel?.querySelector('[data-dock-member-current]')).toBeNull();
    expect(panel?.querySelector('[data-dock-message-count]')).toBeNull();
  });
});

describe('活动面板：这条会话没见过的项', () => {
  /**
   * **换数据源的全部理由。** 这一项在 `TranscriptState.rows` 里一行都没有
   * （`resetRows` 明写没见过的项不建行），此前它在面板上根本不存在。
   */
  it('与会话任务关联的跨会话项在面板上有自己的一行', () => {
    const tree = [
      itemOf({ id: 'root', status: 'done' }),
      itemOf({ id: 'w-9', parentId: 'root', scope: 'workspace', status: 'in_progress' }),
    ];
    render(<ActiveDock rows={[]} tree={tree} />);
    expect(document.querySelectorAll('[data-active-dock-list] [data-dock-row]')).toHaveLength(1);
    expect(document.querySelector('[data-dock-row="task-w-9"]')).not.toBeNull();
  });

  /**
   * 点它落到降级链第③档——**那正是诚实的结果**：这一项确实不在这条对话里，
   * 滚到一个不存在的位置才是错的（`data-dock-target` 那条锚点裁决继续有效）。
   */
  it('点它给出看得见的反馈，而不是静默无反应', () => {
    const tree = [
      itemOf({ id: 'root', status: 'done' }),
      itemOf({ id: 'w-9', parentId: 'root', scope: 'workspace', status: 'in_progress' }),
    ];
    render(<ActiveDock rows={[]} tree={tree} />);
    fireEvent.click(document.querySelector('[data-dock-row="task-w-9"]') as HTMLElement);
    expect(document.querySelector('[data-dock-row-missing]')).not.toBeNull();
  });

  it('树上有行的那一项仍然滚到转录里它自己那一行', () => {
    const target = document.createElement('div');
    target.setAttribute('data-dock-target', 'task-t1');
    document.body.appendChild(target);
    const scrollIntoView = vi.fn();
    target.scrollIntoView = scrollIntoView;

    render(
      <ActiveDock rows={[runningTask]} tree={[itemOf({ id: 't1', status: 'in_progress' })]} />,
    );
    fireEvent.click(document.querySelector('[data-dock-row="task-t1"]') as HTMLElement);

    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
    target.remove();
  });
});

describe('活动面板：依赖的呈现', () => {
  it('单前置画成一条连线，条数与还差几项都摆在结构上', () => {
    const tree = [
      itemOf({ id: 't1', title: '收集资料', status: 'pending' }),
      itemOf({ id: 't3', status: 'blocked', dependsOn: ['t1'] }),
    ];
    render(<ActiveDock rows={[]} tree={tree} />);
    const depends = document
      .querySelector('[data-dock-row="task-t3"]')
      ?.parentElement?.querySelector('[data-dock-row-depends]');
    expect([
      depends?.getAttribute('data-depends-shape'),
      depends?.getAttribute('data-depends-count'),
      depends?.getAttribute('data-depends-pending'),
    ]).toEqual(['link', '1', '1']);
  });

  it('多前置画成一次汇合', () => {
    const tree = [
      itemOf({ id: 't1', title: '收集资料', status: 'pending' }),
      itemOf({ id: 't2', title: '整理提纲', status: 'pending' }),
      itemOf({ id: 't3', status: 'blocked', dependsOn: ['t1', 't2'] }),
    ];
    render(<ActiveDock rows={[]} tree={tree} />);
    const depends = document
      .querySelector('[data-dock-row="task-t3"]')
      ?.parentElement?.querySelector('[data-dock-row-depends]');
    expect([
      depends?.getAttribute('data-depends-shape'),
      depends?.getAttribute('data-depends-count'),
      depends?.getAttribute('data-depends-pending'),
    ]).toEqual(['join', '2', '2']);
  });

  it('前置全 done 的项不摆这一格', () => {
    const tree = [
      itemOf({ id: 't1', status: 'done' }),
      itemOf({ id: 't3', status: 'in_progress', dependsOn: ['t1'] }),
    ];
    render(<ActiveDock rows={[]} tree={tree} />);
    expect(document.querySelector('[data-dock-row-depends]')).toBeNull();
  });

  /**
   * **不把不透明标识摆上屏。** 工作项标识按协议是不透明串，这个仓库为同款毛病修过
   * 两次（「任务列表 cmsk-research」「等待专家 1391874d-…」）。悬空的前置解析不到
   * 标题，那一句就少说一半，而不是退回去摆标识。
   */
  it('悬空的前置照样摆这一格，但整块文字里不出现那个标识', () => {
    const tree = [itemOf({ id: 't3', status: 'pending', dependsOn: ['op4qu3-not-on-tree'] })];
    render(<ActiveDock rows={[]} tree={tree} />);
    const depends = document.querySelector('[data-dock-row-depends]');
    expect(depends).not.toBeNull();
    expect(depends?.textContent?.includes('op4qu3-not-on-tree')).toBe(false);
    expect(depends?.getAttribute('title')?.includes('op4qu3-not-on-tree')).toBe(false);
  });
});
