import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { useExternalWorkflow } from '@/app/composition/use-external-workflow.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

const recipientPorts = vi.hoisted(() => vi.fn());
vi.mock('@/features/external-agent/index.js', async (load) => {
  const actual = await load<typeof import('@/features/external-agent/index.js')>();
  const details = { tasks: [], binding: null, error: '' };
  return {
    ...actual,
    useExternalTasks: () => details,
    useExternalRecipients: (input: { port: unknown }) => {
      recipientPorts(input.port);
      return undefined;
    },
  };
});
afterEach(cleanup);

it('无关渲染保持外部转录入口稳定，断线仍刷新监控连接状态且不跨工作区保留端口', () => {
  const bridge = {
    call: vi.fn(),
    subscribe: () => () => {},
    closed: new Promise<void>(() => {}),
  } as unknown as HostBridge;
  const input = {
    bridge,
    capabilities: [{ id: 'external-agent', enabled: true }],
    current: undefined,
    sessions: [],
    onNativeNew: async () => null,
    lastInput: { text: '' },
    state: { workspaceId: 'one', currentSessionId: 'owner' },
    workspaces: [],
    dispatch: vi.fn(),
    dispatchLive: vi.fn(),
  } as unknown as Parameters<typeof useExternalWorkflow>[0];
  const view = renderHook((props) => useExternalWorkflow(props), { initialProps: input });
  const first = view.result.current;
  view.rerender({ ...input, sessions: [] });
  expect(view.result.current.execution).toBe(first.execution);
  expect(view.result.current.turnActions).toBe(first.turnActions);
  expect(view.result.current.taskCards).toBe(first.taskCards);
  view.rerender({ ...input, state: { ...input.state, currentSessionId: 'another' } });
  expect((view.result.current.taskCards as ReactElement).key).not.toBe(
    (first.taskCards as ReactElement).key,
  );
  view.rerender(input);
  view.rerender({ ...input, bridge: undefined });
  expect(view.result.current.port).toBe(first.port);
  expect(view.result.current.taskCards).not.toBe(first.taskCards);
  expect(
    (view.result.current.taskCards as ReactElement<{ connected: boolean }>).props.connected,
  ).toBe(false);
  view.rerender({ ...input, bridge: undefined, state: { ...input.state, workspaceId: 'two' } });
  expect(view.result.current.port).toBeUndefined();
  expect(view.result.current.taskCards).toBeNull();
});

it('关闭 Agent 运行时后不再向输入框提供外部 @ 候选端口', () => {
  const bridge = {
    call: vi.fn(),
    subscribe: () => () => {},
    closed: new Promise<void>(() => {}),
  } as unknown as HostBridge;
  const input = {
    bridge,
    capabilities: [{ id: 'external-agent', enabled: true }],
    current: undefined,
    sessions: [],
    onNativeNew: async () => null,
    lastInput: { text: '' },
    state: { workspaceId: 'one', currentSessionId: 'owner' },
    workspaces: [],
    dispatch: vi.fn(),
    dispatchLive: vi.fn(),
  } as unknown as Parameters<typeof useExternalWorkflow>[0];
  const view = renderHook((props) => useExternalWorkflow(props), { initialProps: input });
  expect(recipientPorts).toHaveBeenLastCalledWith(expect.any(Object));
  view.rerender({ ...input, capabilities: [{ id: 'external-agent', enabled: false }] });
  expect(recipientPorts).toHaveBeenLastCalledWith(undefined);
  expect(view.result.current.chooseExternal).toBeUndefined();
});
