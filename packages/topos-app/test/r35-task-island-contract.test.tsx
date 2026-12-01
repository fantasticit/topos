import { Component, type ReactNode } from 'react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  TaskIslandProvider,
  TaskIslandSettings,
  useTaskIslandEnabled,
} from '@/features/conversation/ui/tasks/TaskIsland.js';
import { TaskRuntimeProvider } from '@/features/conversation/ui/tasks/TaskRuntime.js';
import { createRpcClient } from '@/platform/host/rpc-client.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? <output data-crashed /> : this.props.children;
  }
}
function Enabled() {
  return <output data-enabled={String(useTaskIslandEnabled())} />;
}
const valid = { enabled: false, position: 'top', display: 'main' };
function fixture(get: unknown, set?: unknown) {
  let receive!: (text: string) => void;
  const call = vi.fn((text: string) => {
    const request = JSON.parse(text) as { id: number; method: string };
    let result = get;
    if (request.method === 'task-status.snapshot') {
      result = { epoch: 'a', revision: 1, connected: true, incompleteWorkspaceIds: [], items: [] };
    } else if (request.method === 'task-island.preferences.set') {
      result = set;
    }
    receive(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }));
  });
  const rpc = createRpcClient({
    bind: (callback) => {
      receive = callback;
    },
    send: call,
  });
  const view = render(
    <Boundary>
      <TaskRuntimeProvider
        workspaceId="w"
        workspaces={[]}
        bridge={rpc as never}
        refresh={async () => {}}
        open={() => {}}
        create={async () => {}}
        select={async () => {}}
        prefill={() => {}}
        configureModel={() => {}}
        modelReady
      >
        <TaskIslandProvider>
          <Enabled />
          <TaskIslandSettings />
        </TaskIslandProvider>
      </TaskRuntimeProvider>
    </Boundary>,
  );
  return {
    view,
    call,
    setRead: (value: unknown) => {
      get = value;
    },
  };
}
it.each([
  undefined,
  null,
  {},
  { ...valid, enabled: 'false' },
  { ...valid, position: 'left' },
  { ...valid, display: {} },
])('真实 RPC 返回非法偏好 %j 时保留默认值并报告可恢复错误', async (value) => {
  const { view } = fixture(value);
  await waitFor(() => expect(view.queryByRole('alert')).not.toBeNull());
  expect(view.container.querySelector('[data-crashed]')).toBeNull();
  expect(view.container.querySelector('[data-enabled]')?.getAttribute('data-enabled')).toBe(
    'false',
  );
  expect(view.getByRole('switch').getAttribute('aria-checked')).toBe('false');
});
it('合法读取生效，非法保存回执不得替换已知偏好', async () => {
  const { view, call } = fixture({ ...valid, enabled: true }, undefined);
  await waitFor(() => expect(view.getByRole('switch').getAttribute('aria-checked')).toBe('true'));
  fireEvent.click(view.getByRole('switch'));
  await waitFor(() =>
    expect(
      call.mock.calls.some(([text]) => JSON.parse(text).method === 'task-island.preferences.set'),
    ).toBe(true),
  );
  await view.findByRole('alert');
  expect(view.getByRole('switch').getAttribute('aria-checked')).toBe('true');
});

it('非法读取可以经现有重新读取入口恢复', async () => {
  const { view, setRead } = fixture(undefined);
  await view.findByRole('alert');
  setRead({ ...valid, enabled: true });
  fireEvent.click(view.getByRole('button', { name: '重新读取' }));
  await waitFor(() => expect(view.queryByRole('alert')).toBeNull());
  expect(view.container.querySelector('[data-enabled]')?.getAttribute('data-enabled')).toBe('true');
});
it('桌面原生配置路径也拒收缺失的 RPC result', async () => {
  const invoke = vi.fn(async (command: string, _args?: unknown) =>
    command === 'status_window_displays' ? [] : undefined,
  );
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  const { view } = fixture(undefined);
  await view.findByRole('alert');
  expect(view.container.querySelector('[data-crashed]')).toBeNull();
  const configurations = invoke.mock.calls.filter(
    ([command]) => command === 'configure_status_window',
  );
  expect(configurations.length).toBeGreaterThan(0);
  for (const [, args] of configurations) {
    expect(args).toMatchObject({ enabled: false, position: 'top', display: null });
  }
});
