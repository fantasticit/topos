import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, waitFor, cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
import {
  SidebarSectionsProvider,
  useSidebarRouteInput,
} from '@/app/composition/SidebarSections.js';
import { useShellContributions } from '@/app/shell/shell-contributions.js';
import { pluginCatalogRowsOf } from '@/features/capabilities/model/plugin-catalog.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
const catalog = pluginCatalogRowsOf([
  {
    id: '@fixture/owner',
    version: '1',
    digest: 'digest',
    source: 'bundled',
    state: 'active',
    capability: { title: '资源', description: '', icon: null },
    controls: ['items.read'],
    surfaces: [
      {
        id: 'fixture-home',
        title: '资源',
        icon: 'folder',
        slot: 'route',
        layout: 'page',
        lifecycle: 'runtime',
        sidebarSection: { method: 'items.read', order: 1 },
      },
    ],
  },
]);
const surface = catalog[0]!.surfaces[0]!;
function Harness() {
  const slots = useShellContributions();
  const selection = useSidebarRouteInput(surface);
  return (
    <>
      {slots.beforeTasks}
      <input data-action readOnly value={JSON.stringify(selection?.input ?? null)} />
      <input data-picked readOnly value={String(selection?.input.selection ?? '')} />
    </>
  );
}
afterEach(cleanup);
describe('真实壳侧栏装配', () => {
  it('由活动清单挂载分区，选择携带输入；停用后移除', async () => {
    const call = vi.fn(async () => ({
      items: [
        { key: 'row-a', title: '资料核对', summary: '待确认', input: { selection: 'row-a' } },
      ],
      actions: [],
    }));
    const bridge = { call } as unknown as HostBridge;
    const open = vi.fn();
    const view = render(
      <SidebarSectionsProvider
        appearance={undefined}
        catalog={catalog}
        bridge={bridge}
        workspaceId="w1"
        onOpen={open}
      >
        <Harness />
      </SidebarSectionsProvider>,
    );
    await waitFor(() => expect(view.container.querySelector('[data-sidebar-item]')).not.toBeNull());
    fireEvent.click(view.container.querySelector('[data-sidebar-item]')!);
    expect(open).toHaveBeenCalledWith('fixture-home');
    expect((view.container.querySelector('[data-picked]') as HTMLInputElement).value).toBe('row-a');
    expect(call).toHaveBeenCalledWith('plugin.call', {
      pluginId: '@fixture/owner',
      method: 'items.read',
      params: { workspaceId: 'w1' },
    });
    view.rerender(
      <SidebarSectionsProvider
        appearance={undefined}
        catalog={[]}
        bridge={bridge}
        workspaceId="w1"
        onOpen={open}
      >
        <Harness />
      </SidebarSectionsProvider>,
    );
    expect(view.container.querySelector('[data-sidebar-section]')).toBeNull();
  });
  it('工作区隔离导航输入，切回时保留先前路由输入', async () => {
    const bridge = {
      call: vi.fn(async () => ({
        items: [{ key: 'row-a', title: '条目甲', input: { selection: 'row-a' } }],
        actions: [],
      })),
    } as unknown as HostBridge;
    const open = vi.fn();
    const view = render(
      <SidebarSectionsProvider
        appearance={undefined}
        catalog={catalog}
        bridge={bridge}
        workspaceId="w1"
        onOpen={open}
      >
        <Harness />
      </SidebarSectionsProvider>,
    );
    await waitFor(() => expect(view.container.querySelector('[data-sidebar-item]')).not.toBeNull());
    fireEvent.click(view.container.querySelector('[data-sidebar-item]')!);
    view.rerender(
      <SidebarSectionsProvider
        appearance={undefined}
        catalog={catalog}
        bridge={bridge}
        workspaceId="w2"
        onOpen={open}
      >
        <Harness />
      </SidebarSectionsProvider>,
    );
    expect((view.container.querySelector('[data-picked]') as HTMLInputElement).value).toBe('');
    view.rerender(
      <SidebarSectionsProvider
        appearance={undefined}
        catalog={catalog}
        bridge={bridge}
        workspaceId="w1"
        onOpen={open}
      >
        <Harness />
      </SidebarSectionsProvider>,
    );
    expect((view.container.querySelector('[data-picked]') as HTMLInputElement).value).toBe('row-a');
  });
  it('切换工作区后晚到旧结果不能填充新分区', async () => {
    let resolveOld: (value: unknown) => void = () => undefined;
    const call = vi.fn((_method: string, params?: Record<string, unknown>) => {
      if ((params?.params as { workspaceId: string }).workspaceId === 'w1') {
        return new Promise((resolve) => {
          resolveOld = resolve;
        });
      }
      return Promise.resolve({ items: [], actions: [] });
    });
    const bridge = { call } as unknown as HostBridge;
    const view = render(
      <SidebarSectionsProvider
        appearance={undefined}
        catalog={catalog}
        bridge={bridge}
        workspaceId="w1"
        onOpen={vi.fn()}
      >
        <Harness />
      </SidebarSectionsProvider>,
    );
    view.rerender(
      <SidebarSectionsProvider
        appearance={undefined}
        catalog={catalog}
        bridge={bridge}
        workspaceId="w2"
        onOpen={vi.fn()}
      >
        <Harness />
      </SidebarSectionsProvider>,
    );
    resolveOld({ items: [{ key: 'old', title: '旧条目', input: {} }], actions: [] });
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    expect(view.container.querySelector('[data-sidebar-item]')).toBeNull();
  });
});

it('准备期间保留同一卡片，切换工作区后旧准备结果不能导航', async () => {
  let finish: (value: unknown) => void = () => undefined;
  const call = vi.fn(async (_method: string, params?: Record<string, unknown>) => {
    if (params?.method === 'items.open') {
      return new Promise((resolve) => {
        finish = resolve;
      });
    }
    return {
      items: [
        {
          key: 'row-a',
          title: '本机助理',
          sessionId: 'private',
          openSession: { method: 'items.open', input: { id: 'row-a' } },
          input: {},
        },
      ],
      actions: [],
    };
  });
  const bridge = { call } as unknown as HostBridge;
  const navigate = vi.fn();
  const element = (workspaceId: string) => (
    <SidebarSectionsProvider
      appearance={undefined}
      catalog={catalog}
      bridge={bridge}
      workspaceId={workspaceId}
      onOpen={vi.fn()}
      onOpenSession={navigate}
    >
      <Harness />
    </SidebarSectionsProvider>
  );
  const view = render(element('w1'));
  await waitFor(() => expect(view.container.querySelector('[data-sidebar-item]')).not.toBeNull());
  const row = view.container.querySelector('[data-sidebar-row]')!;
  const item = row.querySelector('[data-sidebar-item]')!;
  const originalClass = item.className;
  fireEvent.click(item);
  expect(row.getAttribute('aria-busy')).toBe('true');
  expect(row.querySelector('[data-sidebar-item]')).toBe(item);
  expect(item.className).toBe(originalClass);
  view.rerender(element('w2'));
  await act(async () => finish({ sessionId: 'private' }));
  expect(navigate).not.toHaveBeenCalled();
});

it('空分区保留唯一创建动作，原样传回贡献路由输入', async () => {
  const bridge = {
    call: vi.fn(async () => ({
      items: [],
      actions: [{ key: 'create', title: '创建条目', input: { view: 'create' } }],
    })),
  } as unknown as HostBridge;
  const open = vi.fn();
  const view = render(
    <SidebarSectionsProvider
      appearance={undefined}
      catalog={catalog}
      bridge={bridge}
      workspaceId="w1"
      onOpen={open}
    >
      <Harness />
    </SidebarSectionsProvider>,
  );
  await waitFor(() =>
    expect(view.container.querySelector('[data-sidebar-primary-action]')).not.toBeNull(),
  );
  expect(view.container.querySelector('[data-sidebar-section] p')).toBeNull();
  const actions = view.container.querySelectorAll('[data-sidebar-primary-action]');
  expect(actions).toHaveLength(1);
  fireEvent.click(actions[0]!);
  expect(open).toHaveBeenCalledWith('fixture-home');
  // 路由输入由贡献所有者解释；平台仅保持作用域与透传。
  const selection = view.container.querySelector('[data-action]') as HTMLInputElement;
  expect(JSON.parse(selection.value)).toEqual({ view: 'create' });
});

it('会话卡片准备目标后经统一导航进入会话，失败可重试且不打开管理页', async () => {
  const { useReducer } = await import('react');
  const { initialState, reduceApp } = await import('@/app/composition/app-state.js');
  const { emptyLive, reduceLive } = await import('@/app/composition/live-state.js');
  const { useGuardedWorkspaceCommands } =
    await import('@/app/composition/use-guarded-navigation.js');
  let fail = true;
  const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    if (method === 'session.resolve') {
      if (fail) {
        throw new Error('unavailable');
      }
      return {
        workspaceId: 'w1',
        sessionId: 'private',
        phase: 'idle',
        presentation: { hidden: true, identity: { name: '本机助理' } },
      };
    }
    if (params?.method === 'items.open') {
      return { sessionId: 'private' };
    }
    return {
      items: [
        {
          key: 'row-a',
          sessionId: 'private',
          openSession: { method: 'items.open', input: { id: 'row-a' } },
          title: '本机助理',
          input: { selection: 'row-a' },
        },
      ],
      actions: [],
    };
  });
  const bridge = { call } as unknown as HostBridge;
  const manage = vi.fn();
  function NavigationHarness() {
    const [state, dispatch] = useReducer(reduceApp, { ...initialState(), workspaceId: 'w1' });
    const [live, dispatchLive] = useReducer(reduceLive, emptyLive());
    const commands = useGuardedWorkspaceCommands({
      bridge,
      state,
      dispatch,
      dispatchLive,
      current: undefined,
      workspaces: [],
      onSend: undefined,
    });
    return (
      <SidebarSectionsProvider
        appearance={undefined}
        catalog={catalog}
        bridge={bridge}
        workspaceId="w1"
        sessionId={state.currentSessionId}
        onOpen={manage}
        onOpenSession={async (sessionId) => {
          await commands.handleBrowseHistory({ route: 'transcript', workspaceId: 'w1', sessionId });
        }}
      >
        <Harness />
        <output
          data-view={state.route}
          data-session={state.currentSessionId}
          data-known={live.sessions.length}
        />
      </SidebarSectionsProvider>
    );
  }
  const { NavigationGuardProvider, NavigationGuardDialog } =
    await import('@/shared/ui/NavigationGuard.js');
  const view = render(
    <NavigationGuardProvider>
      <NavigationHarness />
      <NavigationGuardDialog />
    </NavigationGuardProvider>,
  );
  await waitFor(() => expect(view.container.querySelector('[data-sidebar-item]')).not.toBeNull());
  const retainedItem = view.container.querySelector('[data-sidebar-item]');
  fireEvent.click(view.container.querySelector('[data-sidebar-item]')!);
  await view.findByRole('alert');
  expect(view.queryByRole('dialog')).toBeNull();
  expect(view.container.querySelector('[data-sidebar-item]')).not.toBeNull();
  expect(view.getByRole('alert').closest('[data-sidebar-row]')).not.toBeNull();
  expect(view.container.querySelector('[data-sidebar-item]')).toBe(retainedItem);
  expect(view.container.querySelector('[data-view]')?.getAttribute('data-view')).toBe('launchpad');
  fail = false;
  fireEvent.click(view.getByRole('alert').querySelector('button')!);
  await waitFor(() =>
    expect(view.container.querySelector('[data-view]')?.getAttribute('data-session')).toBe(
      'private',
    ),
  );
  expect(view.container.querySelector('[data-view]')?.getAttribute('data-view')).toBe('transcript');
  expect(view.container.querySelector('[data-view]')?.getAttribute('data-known')).toBe('1');
  expect(manage).not.toHaveBeenCalled();
  expect(view.container.querySelector('[data-sidebar-item]')).toBe(retainedItem);
  expect(call).toHaveBeenCalledWith('plugin.call', {
    pluginId: '@fixture/owner',
    method: 'items.open',
    params: { id: 'row-a', workspaceId: 'w1' },
  });
});

it('导航重挂载优先显示同一作用域缓存，首次占位与卡片共用高度结构', async () => {
  let resolve: (value: unknown) => void = () => undefined;
  const call = vi.fn(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const bridge = { call } as unknown as HostBridge;
  const content = () => (
    <SidebarSectionsProvider
      appearance={undefined}
      catalog={catalog}
      bridge={bridge}
      workspaceId="stable"
      onOpen={() => undefined}
    >
      <Harness />
    </SidebarSectionsProvider>
  );
  const first = render(content());
  const placeholder = first.container.querySelector('[data-sidebar-placeholder]');
  expect(placeholder).not.toBeNull();
  const rowClass = placeholder?.className;
  await act(async () =>
    resolve({ items: [{ key: 'stable-row', title: '条目', input: {} }], actions: [] }),
  );
  const row = first.container.querySelector('[data-sidebar-row]');
  expect(row?.classList.contains(rowClass!)).toBe(true);
  fireEvent.click(first.container.querySelector('[data-sidebar-item]')!);
  expect(first.container.querySelector('[data-sidebar-row]')).toBe(row);
  expect(call).toHaveBeenCalledTimes(1);
  first.unmount();
  const second = render(content());
  expect(second.container.querySelector('[data-sidebar-placeholder]')).toBeNull();
  expect(second.container.querySelector('[data-sidebar-row]')?.classList.contains(rowClass!)).toBe(
    true,
  );
});

it('连接身份变化不显示旧连接缓存，旧请求也不能回填', async () => {
  const oldBridge = {
    call: vi.fn(async () => ({
      items: [{ key: 'private-row', title: '条目', input: {} }],
      actions: [],
    })),
  } as unknown as HostBridge;
  const renderSection = (bridge: HostBridge) => (
    <SidebarSectionsProvider
      appearance={undefined}
      catalog={catalog}
      bridge={bridge}
      workspaceId="isolated"
      onOpen={() => undefined}
    >
      <Harness />
    </SidebarSectionsProvider>
  );
  const view = render(renderSection(oldBridge));
  await waitFor(() => expect(view.container.querySelector('[data-sidebar-item]')).not.toBeNull());
  const nextBridge = { call: () => new Promise(() => undefined) } as unknown as HostBridge;
  view.rerender(renderSection(nextBridge));
  expect(view.container.querySelector('[data-sidebar-item]')).toBeNull();
  expect(view.container.querySelector('[data-sidebar-placeholder]')).not.toBeNull();
});

it('离开对话路由后清除当前条目标记，返回时按会话身份恢复', async () => {
  const bridge = {
    call: vi.fn(async () => ({
      items: [{ key: 'route-row', title: '条目', input: {}, sessionId: 'session-a' }],
      actions: [],
    })),
  } as unknown as HostBridge;
  const content = (activeRoute: string) => (
    <SidebarSectionsProvider
      appearance={undefined}
      catalog={catalog}
      bridge={bridge}
      workspaceId="route-scope"
      sessionId="session-a"
      activeRoute={activeRoute}
      onOpen={() => undefined}
    >
      <Harness />
    </SidebarSectionsProvider>
  );
  const view = render(content('transcript'));
  await waitFor(() =>
    expect(view.container.querySelector('[data-sidebar-item]')?.getAttribute('aria-current')).toBe(
      'page',
    ),
  );
  const node = view.container.querySelector('[data-sidebar-item]');
  view.rerender(content('plugins'));
  expect(node?.getAttribute('aria-current')).toBeNull();
  view.rerender(content('transcript'));
  expect(node?.getAttribute('aria-current')).toBe('page');
});
