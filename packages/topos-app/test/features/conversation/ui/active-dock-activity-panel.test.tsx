/**
 * **活动面板本体**：总进度那一格、每插件上限的超出说明、停用脚注、过渡期两类的依赖那一格。
 *
 * 判据一律落在 `data-*` 与结构上，不断言文案、不断言样式（`topos/no-presentation-assertion`）。
 * 通用行来自中性合成 owner 的活动描述符。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DOCK_PER_OWNER_LIMIT,
  type DockPlugins,
} from '@/features/conversation/model/activity/active-dock.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { ActiveDock, type DockPluginInfo } from '@/features/conversation/ui/activity/ActiveDock.js';
import type { WorkItemView } from '@topos/plugin-work/wire';

import { activityRows, FIXTURE_OWNER } from '../../../fixtures/plugin-activity.js';

const WIDE_VIEWPORT = 1600;
const OTHER_OWNER = '@fixture/other';

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', {
    writable: true,
    configurable: true,
    value: WIDE_VIEWPORT,
  });
});

afterEach(() => {
  cleanup();
});

function progressOf(): readonly (string | null | undefined)[] {
  const node = document.querySelector('[data-dock-progress]');
  return [node?.getAttribute('data-progress-done'), node?.getAttribute('data-progress-total')];
}

function infoOf(dock: Partial<DockPlugins> = {}, onManage?: () => void): DockPluginInfo {
  return {
    dock: { dependsOn: () => false, disabled: () => false, ...dock },
    titleOf: (owner) => `插件 ${owner}`,
    ...(onManage === undefined ? {} : { onManage }),
  };
}

describe('活动面板：总进度', () => {
  it('按活动条目汇总：终态离开列表但计入分母，done 才计分子', () => {
    const rows = activityRows([
      { key: 'a', status: 'done' },
      { key: 'b', status: 'failed' },
      { key: 'c', status: 'running' },
    ]);
    render(<ActiveDock rows={rows} />);
    expect(progressOf()).toEqual(['1', '3']);
    expect(document.querySelectorAll('[data-active-dock-list] [data-dock-row]')).toHaveLength(1);
  });

  it('没有可数的状态时不摆进度那一格，面板本身照常在', () => {
    render(<ActiveDock rows={activityRows([{ key: 'a' }])} />);
    expect(document.querySelector('[data-active-dock]')).not.toBeNull();
    expect(document.querySelector('[data-dock-progress]')).toBeNull();
  });

  it('总进度有一个非空的读屏名', () => {
    render(<ActiveDock rows={activityRows([{ key: 'a', status: 'running' }])} />);
    expect(
      (document.querySelector('[data-dock-progress]')?.getAttribute('aria-label') ?? '').length,
    ).toBeGreaterThan(0);
  });

  /*
   * **哨兵，不是区分力断言**：实现里没有任何代码会画出这几个标记；留着钉住 D5 的两条裁决
   * （不做「每位成员各自的 n/m」与累计消息计数）。不要把它算进变异检验成绩。
   */
  it('不出现按成员分的进度、也不出现累计消息计数', () => {
    const member: GuiRow = {
      id: 'member::侦查手::m1',
      kind: 'member',
      seq: 1,
      frozen: false,
      name: '侦查手',
      status: 'running',
    };
    render(<ActiveDock rows={[member]} />);
    const panel = document.querySelector('[data-active-dock]');
    expect(panel?.querySelector('[data-dock-member-progress]')).toBeNull();
    expect(panel?.querySelector('[data-dock-message-count]')).toBeNull();
  });
});

describe('活动面板：每插件上限与停用', () => {
  it('超出上限的插件在它最后一行之后跟一条超出说明，别的插件后面没有', () => {
    const many = Array.from({ length: DOCK_PER_OWNER_LIMIT + 3 }, (_, index) => ({
      key: `a${String(index)}`,
      status: 'running',
    }));
    const rows = activityRows([...many, { key: 'b', owner: OTHER_OWNER, status: 'running' }]);
    render(<ActiveDock rows={rows} plugins={infoOf()} />);

    const list = document.querySelector('[data-active-dock-list]');
    const children = [...(list?.children ?? [])];
    const notes = children.filter((node) => node.hasAttribute('data-dock-overflow'));
    expect(list?.querySelectorAll('[data-dock-row]')).toHaveLength(DOCK_PER_OWNER_LIMIT + 1);
    expect(notes).toHaveLength(1);
    // 超出说明紧跟在该插件第 12 行之后、另一个插件的行之前。
    expect(children.indexOf(notes[0] as Element)).toBe(DOCK_PER_OWNER_LIMIT);
    expect(notes[0]?.textContent?.includes(String(3))).toBe(true);
  });

  it('徽章上的未完成数把超出上限没画出来的那几项也算上', () => {
    Object.defineProperty(window, 'innerWidth', {
      writable: true,
      configurable: true,
      value: 800,
    });
    const many = Array.from({ length: DOCK_PER_OWNER_LIMIT + 2 }, (_, index) => ({
      key: `a${String(index)}`,
      status: 'running',
    }));
    render(<ActiveDock rows={activityRows(many)} plugins={infoOf()} />);
    expect(document.querySelector('[data-active-dock-count]')?.textContent).toBe(
      String(DOCK_PER_OWNER_LIMIT + 2),
    );
  });

  it('本次打开期间刚停用的插件：它的行移除，留一条脚注，「管理插件」走宿主给的去处', () => {
    const rows = activityRows([
      { key: 'a', status: 'running' },
      { key: 'b', owner: OTHER_OWNER, status: 'running' },
    ]);
    const onManage = vi.fn();
    const { rerender } = render(<ActiveDock rows={rows} plugins={infoOf({}, onManage)} />);
    expect(document.querySelector('[data-dock-disabled]')).toBeNull();

    const disabled = infoOf({ disabled: (owner) => owner === FIXTURE_OWNER }, onManage);
    rerender(<ActiveDock rows={rows} plugins={disabled} />);

    expect(document.querySelectorAll('[data-active-dock-list] [data-dock-row]')).toHaveLength(1);
    const note = document.querySelector('[data-dock-disabled]');
    expect(note).not.toBeNull();
    fireEvent.click(note?.querySelector('button') as HTMLElement);
    expect(onManage).toHaveBeenCalledTimes(1);
  });

  it('打开面板时就已停用的插件不留脚注——没见过它在用，就没有「刚停用」可说', () => {
    const rows = activityRows([
      { key: 'a', status: 'running' },
      { key: 'b', owner: OTHER_OWNER, status: 'running' },
    ]);
    render(
      <ActiveDock rows={rows} plugins={infoOf({ disabled: (owner) => owner === FIXTURE_OWNER })} />,
    );
    expect(document.querySelector('[data-dock-disabled]')).toBeNull();
  });
});

describe('活动面板：过渡期成员行的依赖那一格', () => {
  function itemOf(overrides: Partial<WorkItemView> & { readonly id: string }): WorkItemView {
    return {
      title: `任务 ${overrides.id}`,
      status: 'pending',
      scope: 'session',
      assignee: 'topos.team.member',
      ...overrides,
    };
  }

  const member: GuiRow = {
    id: 'member::侦查手::t3',
    kind: 'member',
    seq: 1,
    frozen: false,
    name: '侦查手',
    status: 'running',
  };

  function dependsNode(): Element | null | undefined {
    return document
      .querySelector(`[data-dock-row="${member.id}"]`)
      ?.parentElement?.querySelector('[data-dock-row-depends]');
  }

  it('单前置画成一条连线，条数与还差几项都摆在结构上', () => {
    const tree = [
      itemOf({ id: 't1', title: '收集资料' }),
      itemOf({ id: 't3', status: 'blocked', dependsOn: ['t1'] }),
    ];
    render(<ActiveDock rows={[member]} tree={tree} />);
    const depends = dependsNode();
    expect([
      depends?.getAttribute('data-depends-shape'),
      depends?.getAttribute('data-depends-count'),
      depends?.getAttribute('data-depends-pending'),
    ]).toEqual(['link', '1', '1']);
  });

  it('多前置画成一次汇合', () => {
    const tree = [
      itemOf({ id: 't1', title: '收集资料' }),
      itemOf({ id: 't2', title: '整理提纲' }),
      itemOf({ id: 't3', status: 'blocked', dependsOn: ['t1', 't2'] }),
    ];
    render(<ActiveDock rows={[member]} tree={tree} />);
    const depends = dependsNode();
    expect([
      depends?.getAttribute('data-depends-shape'),
      depends?.getAttribute('data-depends-count'),
      depends?.getAttribute('data-depends-pending'),
    ]).toEqual(['join', '2', '2']);
  });

  it('悬空的前置照样摆这一格，但整块文字里不出现那个标识', () => {
    const tree = [itemOf({ id: 't3', dependsOn: ['op4qu3-not-on-tree'] })];
    render(<ActiveDock rows={[member]} tree={tree} />);
    const depends = dependsNode();
    expect(depends).not.toBeNull();
    expect(depends?.textContent?.includes('op4qu3-not-on-tree')).toBe(false);
    expect(depends?.getAttribute('title')?.includes('op4qu3-not-on-tree')).toBe(false);
  });
});
