import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useExternalTasks } from '@/surface/application/use-external-tasks.js';
import { createExternalAgentPort } from '@/surface/data/port.js';
import { MONITOR_TOPIC } from '@/surface/data/monitor-port.js';
import type { ExternalAgentPort, ExternalTaskView } from '@/surface/model/types.js';
import { bridgeClient, type HostBridge } from '@test/surface/support/bridge-client.js';
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it.each(['session', 'port', 'disabled'] as const)(
  '改变查询作用域（%s）后，失败或停用不继承原会话引擎与任务',
  async (change) => {
    let fail = false;
    const binding = { sessionId: 'a', agent: 'codex', project: 'D:/Projects/project' };
    const tasks: readonly ExternalTaskView[] = [
      {
        id: 'task-a',
        sessionId: 'a',
        ownerSessionId: 'a',
        task: '检查文件',
        status: 'completed',
        revision: 1,
        profile: { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true },
        directory: { project: binding.project, cwd: binding.project },
        queue: [],
      },
    ];
    const call = vi.fn(async (method: string, params?: unknown) => {
      if (fail) {
        throw new Error('连接中断');
      }
      if (method === 'plugin.list') {
        return [
          {
            id: '@fixture/external-agent',
            controls: ['external-agent.binding', 'external-agent.tasks'],
          },
        ];
      }
      if (method === 'plugin.call') {
        const request = params as { readonly method: string };
        if (request.method === 'external-agent.binding') {
          return binding;
        }
        if (request.method === 'external-agent.tasks') {
          return tasks;
        }
        throw new Error(`出现未声明的插件调用：${request.method}`);
      }
      throw new Error(`出现旧顶层调用：${method}`);
    });
    const client = bridgeClient({ call } as unknown as HostBridge);
    const port = createExternalAgentPort(client, 'workspace-a');
    const initialProps: { port: ExternalAgentPort | undefined; sessionId: string } = {
      port,
      sessionId: 'a',
    };
    const { result, rerender } = renderHook(
      (props) => useExternalTasks(props.port, props.sessionId),
      { initialProps },
    );
    await waitFor(() => expect(result.current.binding).toEqual(binding));
    expect(result.current.tasks).toEqual(tasks);
    fail = true;
    let nextPort: ExternalAgentPort | undefined = port;
    if (change === 'disabled') {
      nextPort = undefined;
    } else if (change === 'port') {
      nextPort = createExternalAgentPort(client, 'workspace-b');
    }
    rerender({
      port: nextPort,
      sessionId: change === 'session' ? 'b' : 'a',
    });
    if (change !== 'disabled') {
      await waitFor(() => expect(result.current.error).not.toBe(''));
    }
    expect(result.current.binding).toBeNull();
    expect(result.current.tasks).toEqual([]);
  },
);

it('空闲会话不周期查询，本插件监控主题合并刷新并在卸载后退订', async () => {
  vi.useFakeTimers();
  const call = vi.fn(async (method: string, params?: unknown) => {
    if (method === 'plugin.list') {
      return [
        {
          id: '@fixture/external-agent',
          controls: ['external-agent.binding', 'external-agent.tasks'],
        },
      ];
    }
    if (method === 'plugin.call') {
      const request = params as { readonly method: string };
      if (request.method === 'external-agent.binding') {
        return null;
      }
      if (request.method === 'external-agent.tasks') {
        return [];
      }
      throw new Error(`出现未声明的插件调用：${request.method}`);
    }
    throw new Error(`出现旧顶层调用：${method}`);
  });
  const client = bridgeClient({ call } as unknown as HostBridge);
  const unsubscribe = vi.spyOn(client, 'subscribe');
  const port = createExternalAgentPort(client, 'workspace');
  const view = renderHook(() => useExternalTasks(port, 'native'));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(200);
  });
  const settled = call.mock.calls.length;
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60000);
  });
  expect(call).toHaveBeenCalledTimes(settled);
  const changed = (workspaceId: string) =>
    client.emit(MONITOR_TOPIC, { epoch: 'e', workspaceId, version: 1 });
  act(() => {
    changed('other');
    changed('workspace');
    changed('workspace');
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(100);
  });
  // 别的工作区的失效不算；同一工作区的两次失效合并成一次重读（绑定 + 任务两次调用）。
  expect(call).toHaveBeenCalledTimes(settled + 2);
  view.unmount();
  expect(unsubscribe).toHaveBeenCalledTimes(1);
  act(() => changed('workspace'));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(100);
  });
  expect(call).toHaveBeenCalledTimes(settled + 2);
});

/*
 * **没开外部 Agent 时，任务表的身份也要稳定。** 从前这一档每次渲染都交一个新的空数组，
 * 依赖它的任务卡片（进转录底部那一格）于是每一帧都换身份，把转录的 `memo` 打穿。
 */
it('停用时每次渲染交回同一份空任务表', () => {
  const { result, rerender } = renderHook(() => useExternalTasks(undefined, 'a'));
  const first = result.current.tasks;
  rerender();
  expect(result.current.tasks).toBe(first);
});

/*
 * **刷新回来的内容没变，就不写状态。** 这个 hook 挂在根组件上：每写一次，整棵树从根
 * 重渲一遍。有活跃任务时它每 1.5 秒轮询一次，会话的每一个状态 / 队列 / 工作项信封还会
 * 额外触发一次刷新——绝大多数时候答回来的是同一份。
 */
it('刷新答回同一份内容时不触发重渲', async () => {
  const task: ExternalTaskView = {
    id: 'task-a',
    sessionId: 'a',
    ownerSessionId: 'a',
    task: '检查文件',
    status: 'running',
    revision: 1,
    profile: { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true },
    directory: { project: 'D:/p', cwd: 'D:/p' },
    queue: [],
  };
  let notify = (): void => undefined;
  const port = {
    binding: vi.fn(async () => null),
    tasks: vi.fn(async () => [{ ...task }]),
    watch: (_sessionId: string, listener: () => void) => {
      notify = listener;
      return () => undefined;
    },
  } as unknown as ExternalAgentPort;
  let renders = 0;
  const { result } = renderHook(() => {
    renders += 1;
    return useExternalTasks(port, 'a');
  });
  await waitFor(() => expect(result.current.tasks).toHaveLength(1));
  const settled = renders;
  const fetched = vi.mocked(port.tasks).mock.calls.length;
  act(() => notify());
  await waitFor(() => expect(vi.mocked(port.tasks).mock.calls.length).toBeGreaterThan(fetched));
  await act(async () => {
    await Promise.resolve();
  });
  expect(renders).toBe(settled);
});
