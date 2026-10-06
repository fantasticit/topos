import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { ExternalComposer } from '@/features/external-agent/ui/ExternalComposer.js';
import { ExternalTaskDetails } from '@/features/external-agent/ui/ExternalTaskDetails.js';
import { createExternalAgentPort } from '@/features/external-agent/data/port.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { ExternalTaskView } from '@/features/external-agent/model/types.js';

it('没有主模型时，外部输入区能在执行中追加指令并停止', async () => {
  const user = userEvent.setup();
  const send = vi.fn();
  const stop = vi.fn();
  render(
    <ExternalComposer
      binding={{ agent: 'codex', project: 'D:/project', sessionId: 'external' }}
      state={{
        workspaceId: 'workspace',
        currentSessionId: 'external',
        sandboxMode: 'workspace-write',
        pendingPrompt: '',
        composerSendShortcut: 'enter',
        appShortcuts: { stopGeneration: 'Escape' },
      }}
      current={{
        sessionId: 'external',
        workspaceId: 'workspace',
        phase: 'running',
        pendingRequests: [],
      }}
      dispatch={vi.fn()}
      placement="transcript"
      workspaces={[]}
      library={[]}
      models={[]}
      currentModelId={null}
      lastError=""
      onSend={send}
      onStop={stop}
      onAnswer={vi.fn()}
      onSelectModel={vi.fn()}
      onSelectWorkspace={vi.fn()}
      onCreateWorkspace={vi.fn()}
    />,
  );
  await user.click(screen.getByLabelText('外部任务指令'));
  await user.keyboard('继续修改文件{Enter}');
  expect(send).toHaveBeenCalledWith({
    text: '继续修改文件',
    workspaceId: 'workspace',
    sandboxMode: 'workspace-write',
  });
  await user.click(screen.getByRole('button', { name: '停止' }));
  expect(stop).toHaveBeenCalledTimes(1);
});

it('等待回答时仍保留工作目录与停止入口', async () => {
  const stop = vi.fn();
  render(
    <ExternalComposer
      binding={{ agent: 'codex', project: 'D:/project', sessionId: 'external' }}
      state={{
        workspaceId: 'workspace',
        currentSessionId: 'external',
        sandboxMode: 'workspace-write',
        pendingPrompt: '',
        composerSendShortcut: 'enter',
        appShortcuts: { stopGeneration: 'Escape' },
      }}
      current={{
        sessionId: 'external',
        workspaceId: 'workspace',
        phase: 'needs-input',
        pendingRequests: [{ id: 'request', request: { type: 'input', prompt: '请确认' } }],
      }}
      dispatch={vi.fn()}
      placement="transcript"
      workspaces={[]}
      library={[]}
      models={[]}
      currentModelId={null}
      lastError=""
      onSend={vi.fn()}
      onStop={stop}
      onAnswer={vi.fn()}
      onSelectModel={vi.fn()}
      onSelectWorkspace={vi.fn()}
      onCreateWorkspace={vi.fn()}
    />,
  );

  expect(document.querySelector('[data-external-workdir]')).not.toBeNull();
  await userEvent.click(screen.getByRole('button', { name: '停止当前执行' }));
  expect(stop).toHaveBeenCalledTimes(1);
});

const task: ExternalTaskView = {
  id: 'task',
  sessionId: 'external',
  ownerSessionId: 'owner',
  task: '修改文件',
  status: 'completed',
  revision: 3,
  profile: { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true },
  directory: {
    project: 'D:/project',
    cwd: 'D:/tree',
    git: {
      repository: 'D:/project',
      worktree: 'D:/tree',
      taskBranch: 'codex/external-agent/task',
      head: 'base',
    },
  },
  queue: [],
};
it('选择合入目标会刷新指纹，审阅过期后清除确认，再次审阅才可合入', async () => {
  let revision = 0;
  let merges = 0;
  const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    if (method === 'plugin.list') {
      return [
        {
          id: '@fixture/external-owner',
          controls: ['external-agent.logs', 'external-agent.diff', 'external-agent.merge'],
        },
      ];
    }
    if (method === 'plugin.call') {
      const request = params as {
        readonly method?: string;
        readonly params?: Record<string, unknown>;
      };
      if (request.method === 'external-agent.logs') {
        return [];
      }
      if (request.method === 'external-agent.diff') {
        return {
          fingerprint: String(++revision),
          targetHead: '12345678',
          cleanTarget: true,
          patch: 'file diff',
          files: [],
          truncated: false,
          detachedTarget: true,
          availableBranches: ['main'],
          ...(request.params?.targetBranch ? { targetBranch: request.params.targetBranch } : {}),
        };
      }
      if (request.method === 'external-agent.merge' && merges++ === 0) {
        throw new Error('预览已过期');
      }
      return { conflict: true };
    }
    throw new Error(`出现旧顶层调用：${method}`);
  });
  const port = createExternalAgentPort({ call } as unknown as HostBridge)!;
  render(<ExternalTaskDetails port={port} task={task} sessionId="owner" onClose={vi.fn()} />);
  await userEvent.click(screen.getByRole('tab', { name: '文件差异' }));
  await userEvent.click(screen.getByRole('button', { name: '查看或刷新差异' }));
  const selection = await screen.findByLabelText('合入目标分支');
  fireEvent.change(selection, { target: { value: 'main' } });
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith('plugin.call', {
      pluginId: '@fixture/external-owner',
      method: 'external-agent.diff',
      params: { sessionId: 'owner', taskId: 'task', targetBranch: 'main' },
    }),
  );
  const confirm = screen.getByRole('checkbox');
  await userEvent.click(confirm);
  await userEvent.click(screen.getByRole('button', { name: '提交并合入' }));
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith('plugin.call', {
      pluginId: '@fixture/external-owner',
      method: 'external-agent.merge',
      params: {
        sessionId: 'owner',
        taskId: 'task',
        fingerprint: '2',
        targetBranch: 'main',
      },
    }),
  );
  await waitFor(() => expect((confirm as HTMLInputElement).checked).toBe(false));
  expect((screen.getByRole('button', { name: '提交并合入' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
});
