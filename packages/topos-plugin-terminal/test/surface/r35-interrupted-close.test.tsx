// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TerminalPane } from '@/surface/terminal-workspace.js';
import { r35ControlFixture } from '@/../test/r35-control-fixture.js';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

vi.mock('@xterm/xterm', () => ({ Terminal: class {} }));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class {} }));
afterEach(cleanup);

it('R35 宿主重启后已中断终端可由真实关闭入口移除', async () => {
  const f = await r35ControlFixture();
  const outcomes: { method: string; code?: string }[] = [];
  let closeSettled = false;
  const client = {
    callControl: async (method: string, params: Record<string, unknown> = {}) => {
      try {
        return await f.restarted.handle(f.context, method, params);
      } catch (error) {
        const code = (error as { code?: string }).code;
        outcomes.push({ method, ...(code === undefined ? {} : { code }) });
        throw error;
      } finally {
        if (method === 'terminal.close') {
          closeSettled = true;
        }
      }
    },
    report: async () => undefined,
  } as unknown as PluginSurfaceClient;
  try {
    const listed = (await f.restarted.handle(f.context, 'terminal.list', {})) as {
      state: string;
    }[];
    expect(listed[0]?.state).toBe('interrupted');
    const view = render(
      <TerminalPane client={client} workspaceId="w" workspaceName="工作区" sessionId="a" />,
    );
    await screen.findByRole('tab');
    fireEvent.click(screen.getByRole('button', { name: '关闭终端 1' }));
    await waitFor(() => expect(closeSettled).toBe(true));
    console.info(
      'R35_TERMINAL',
      JSON.stringify({ openedState: f.opened.state, listedState: listed[0]?.state, outcomes }),
    );
    // 通过真实关闭入口验收标签移除与持久清单，避免只看 RPC 成功。
    expect(view.queryAllByRole('tab')).toHaveLength(0);
    expect(await f.restarted.handle(f.context, 'terminal.list', {})).toEqual([]);
  } finally {
    cleanup();
    await f.dispose();
  }
});

it('R35 活终端关闭后再次列举不应恢复已关闭实例', async () => {
  const f = await r35ControlFixture();
  try {
    await f.first.handle(f.context, 'terminal.close', {
      workspaceId: 'w',
      sessionId: 'a',
      ...f.opened,
    });
    const listed = (await f.first.handle(f.context, 'terminal.list', {})) as {
      id: string;
      state: string;
    }[];
    console.info('R35_CLOSED_LIST', JSON.stringify(listed.map(({ state }) => ({ state }))));
    expect(listed.map((one) => one.id)).not.toContain(f.opened.id);
  } finally {
    await f.dispose();
  }
});

// 宿主切换任务时只改变面板的 sessionId；插件侧须保证切走不关闭、切回可恢复。
// 导航守卫与任务切换本身由应用包的 r35-running-navigation 用例在真实 App 中看护。
it('R35 已中断终端随任务切换隐藏且不被关闭，切回后恢复', async () => {
  const f = await r35ControlFixture();
  const calls: string[] = [];
  let loaded = 0;
  const client = {
    callControl: async (method: string, params: Record<string, unknown> = {}) => {
      calls.push(method);
      return f.restarted.handle(f.context, method, params);
    },
    // 面板在列举结果落入状态后才上报活跃度，借它判定一次加载已经完成。
    report: async () => {
      loaded++;
    },
  } as unknown as PluginSurfaceClient;
  const pane = (sessionId: string) => (
    <TerminalPane client={client} workspaceId="w" workspaceName="工作区" sessionId={sessionId} />
  );
  try {
    expect(await f.restarted.handle(f.context, 'terminal.list', {})).toMatchObject([
      { state: 'interrupted' },
    ]);
    const view = render(pane('a'));
    await view.findByRole('tab');
    const loadedBefore = loaded;
    view.rerender(pane('b'));
    // 先等 b 的列举真正落入状态，再断言无标签，避免把加载中的空态误当结果。
    await waitFor(() => expect(loaded).toBeGreaterThan(loadedBefore));
    expect(view.queryAllByRole('tab')).toHaveLength(0);
    view.rerender(pane('a'));
    await view.findByRole('tab');
    expect(calls).not.toContain('terminal.close');
    expect(await f.restarted.handle(f.context, 'terminal.list', {})).toMatchObject([
      { state: 'interrupted' },
    ]);
  } finally {
    cleanup();
    await f.dispose();
  }
});
