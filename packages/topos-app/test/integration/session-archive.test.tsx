/**
 * **归档一个会话。**
 *
 * 宿主一直有 `session.archive`（中断该会话、从会话表移除、释放写锁，并写下归档标记）。
 * 界面从没调过它：侧栏的任务只增不减，用户攒了几十条跑完的任务，唯一的办法是
 * 关掉客户端。
 *
 * 一条必须如实反映的事实：**归档从任务列表消失**。会话日志留在盘上——拿走字节的只有
 * 「设置 → 已归档任务」里的永久删除（`session-unarchive.test.tsx` 与宿主的
 * `archived-tasks.test.ts` 各守一半）。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { initialState, type AppAction } from '@/app/composition/app-state.js';
import { archiveSession, leftBehindByArchive } from '@/app/composition/host-commands.js';
import type { LiveAction } from '@/app/composition/live-state.js';
import { AppSidebar } from '@/app/shell/AppSidebar.js';
import { type UiSession } from '@/features/conversation/model/session.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

afterEach(() => {
  cleanup();
});

function session(sessionId: string): UiSession {
  return { sessionId, workspaceId: 'w1', phase: 'idle', pendingRequests: [] };
}

function fakeBridge(rows: Readonly<Record<string, unknown>>): HostBridge & {
  readonly calls: Array<{ method: string; params?: Record<string, unknown> }>;
} {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = [];
  return {
    calls,
    call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
      calls.push(params === undefined ? { method } : { method, params });
      if (method === 'session.archive') {
        return { archived: true };
      }
      if (!Object.hasOwn(rows, method)) {
        throw new Error(`未知方法 ${method}`);
      }
      return rows[method] ?? [];
    }),
    attach: vi.fn(),
    detach: vi.fn(),
  } as never;
}

describe('归档会话', () => {
  it('走 session.archive，带上要归档的那一个', async () => {
    const bridge = fakeBridge({ 'session.list': [] });

    await archiveSession(bridge, 's1', 'w1', () => undefined);

    expect(bridge.calls[0]).toEqual({ method: 'session.archive', params: { sessionId: 's1' } });
  });

  it('归档后优先重问全部工作区的会话表——列表由宿主说了算，不本地猜', async () => {
    const bridge = fakeBridge({ 'session.list': [] });

    await archiveSession(bridge, 's1', 'w1', () => undefined);

    expect(bridge.calls[1]).toEqual({ method: 'session.list-all' });
    expect(bridge.calls[2]).toEqual({ method: 'session.list', params: { workspaceId: 'w1' } });
  });

  it('宿主说没了就没了', async () => {
    const bridge = fakeBridge({
      'session.list': [{ sessionId: 's2', workspaceId: 'w1', phase: 'idle' }],
    });
    const actions: LiveAction[] = [];

    const sessions = await archiveSession(bridge, 's1', 'w1', (action) => actions.push(action));

    expect([sessions?.map((one) => one.sessionId), actions]).toEqual([
      ['s2'],
      [{ type: 'hydrate', sessions: [session('s2')] }],
    ]);
  });

  it('新宿主返回空的全局清单时不再回问旧接口', async () => {
    const bridge = fakeBridge({ 'session.list-all': [], 'session.list': [session('s1')] });

    const sessions = await archiveSession(bridge, 's1', 'w1', () => undefined);

    expect(sessions).toEqual([]);
    expect(bridge.calls).toHaveLength(2);
  });

  /*
   * **归档就是从任务列表拿走。** 宿主以前会把盘上有日志的会话再列回来，
   * 于是发过一句之后点归档，行还在——按钮像坏了。
   */
  it('归档后列表里不再出现这一条，哪怕宿主还把日志会话列回来', async () => {
    const bridge = fakeBridge({
      'session.list': [{ sessionId: 's1', workspaceId: 'w1', phase: 'idle' }],
    });

    const sessions = await archiveSession(bridge, 's1', 'w1', () => undefined);

    expect(sessions?.map((one) => one.sessionId)).toEqual([]);
  });

  /**
   * **用户报的就是这一条：归档一个旧任务之后，新任务跑到了列表最下面。**
   *
   * 归档会把整份列表换成后台重列的那一份，而后台那一份的顺序是「内存里的按创建先后、
   * 盘上恢复的按 id 字典序」——id 是随机 uuid。所以判据要一路走到屏幕上：
   * 后台带来的时刻只要在解析层被丢掉一次，界面就静悄悄退回按数组顺序排，
   * 而没有任何一处会报错。
   */
  it('归档之后重列，屏幕上仍是「最近创建的在最前」', async () => {
    const bridge = fakeBridge({
      'session.list': [
        { sessionId: '刚建的', workspaceId: 'w1', phase: 'idle', createdAt: 3_000 },
        { sessionId: 'a-去年的', workspaceId: 'w1', phase: 'idle', createdAt: 1_000 },
        { sessionId: 'b-上周的', workspaceId: 'w1', phase: 'idle', createdAt: 2_000 },
      ],
    });

    const sessions = await archiveSession(bridge, '归档掉的', 'w1', () => undefined);
    render(
      <AppSidebar
        state={{ ...initialState(), workspaceId: 'w1', sessions: sessions ?? [] }}
        dispatch={() => undefined}
        workspaces={[{ id: 'w1', name: '测试' }]}
      />,
    );
    const shown = [...document.querySelectorAll('[data-session]')].map((node) =>
      node.getAttribute('data-session'),
    );

    expect(shown).toEqual(['刚建的', 'b-上周的', 'a-去年的']);
  });

  it('旧宿主降级时，没有工作区标识就不硬编一个', async () => {
    const bridge = fakeBridge({ 'session.list': [] });

    await archiveSession(bridge, 's1', '', () => undefined);

    expect(bridge.calls[1]).toEqual({ method: 'session.list-all' });
    expect(bridge.calls[2]).toEqual({ method: 'session.list' });
  });

  it('宿主不认这个方法时把话说出来，而不是静默什么都没发生', async () => {
    const bridge = {
      call: vi.fn(async () => {
        throw new Error('未知方法 session.archive');
      }),
      attach: vi.fn(),
      detach: vi.fn(),
    } as never as HostBridge;
    const actions: LiveAction[] = [];

    const sessions = await archiveSession(bridge, 's1', 'w1', (action) => actions.push(action));

    expect([sessions, actions.map((one) => one.type)]).toEqual([undefined, ['error']]);
  });
});

describe('归档掉的正是当前那条时', () => {
  it('它真从列表消失了才离开转录页', () => {
    expect(leftBehindByArchive([session('s2')], 's1', 's1')).toBe(true);
  });

  it('宿主仍列着它就留在原地——它还看得见，界面别自作主张', () => {
    expect(leftBehindByArchive([session('s1')], 's1', 's1')).toBe(false);
  });

  it('归档的不是当前那条时不动当前视图', () => {
    expect(leftBehindByArchive([session('s1')], 's2', 's1')).toBe(false);
  });
});

describe('侧栏上的归档入口', () => {
  it('每条任务都给得出归档的入口', () => {
    render(
      <AppSidebar
        state={{ ...initialState(), sessions: [session('s1')] }}
        dispatch={() => undefined}
        workspaces={[]}
        onArchiveSession={() => undefined}
      />,
    );

    expect(document.querySelector('[data-archive-session="s1"]')).not.toBeNull();
  });

  it('点归档只归档，不顺手切到那条会话上去', async () => {
    const user = userEvent.setup();
    const archived: string[] = [];
    const actions: AppAction[] = [];
    render(
      <AppSidebar
        state={{ ...initialState(), sessions: [session('s1')] }}
        dispatch={(action) => actions.push(action)}
        workspaces={[]}
        onArchiveSession={(sessionId) => archived.push(sessionId)}
      />,
    );

    await user.click(document.querySelector('[data-archive-session="s1"]')!);

    expect([archived, actions]).toEqual([['s1'], []]);
  });

  it('没接归档能力时不画这个入口——没有能力就别画按钮', () => {
    render(
      <AppSidebar
        state={{ ...initialState(), sessions: [session('s1')] }}
        dispatch={() => undefined}
        workspaces={[]}
      />,
    );

    expect(document.querySelector('[data-archive-session]')).toBeNull();
  });

  it('任务行是 antd 按钮', () => {
    render(
      <AppSidebar
        state={{ ...initialState(), sessions: [session('s1')] }}
        dispatch={() => undefined}
        workspaces={[]}
        onArchiveSession={() => undefined}
      />,
    );

    const row = document.querySelector('[data-session="s1"]');
    expect(row?.className.includes('ant-btn')).toBe(true);
  });

  it('一级导航是 antd 按钮', () => {
    render(<AppSidebar state={initialState()} dispatch={() => undefined} workspaces={[]} />);

    const nav = document.querySelector('[data-nav="catalog"]');
    expect(nav?.tagName).toBe('BUTTON');
    expect(nav?.className.includes('ant-btn')).toBe(true);
  });
});
