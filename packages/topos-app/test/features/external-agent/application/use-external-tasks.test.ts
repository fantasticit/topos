import { renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useExternalTasks } from '@/features/external-agent/application/use-external-tasks.js';
import { createExternalAgentPort } from '@/features/external-agent/data/port.js';
import type { ExternalAgentPort, ExternalTaskView } from '@/features/external-agent/model/types.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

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
    const call = vi.fn(async (method: string) => {
      if (fail) {
        throw new Error('连接中断');
      }
      return method === 'external-agent.binding' ? binding : tasks;
    });
    const bridge = { call } as unknown as HostBridge;
    const port = createExternalAgentPort(bridge, 'workspace-a');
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
    let nextPort = port;
    if (change === 'disabled') {
      nextPort = undefined;
    } else if (change === 'port') {
      nextPort = createExternalAgentPort(bridge, 'workspace-b');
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
