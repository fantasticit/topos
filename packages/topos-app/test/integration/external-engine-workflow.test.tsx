import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import {
  prepareExternalTask,
  useExternalWorkflow,
} from '@/app/composition/use-external-workflow.js';
import { initialState } from '@/app/composition/app-state.js';
import { sendLive } from '@/app/composition/app-flows.js';
import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

it('从入口新建外部任务时，等新会话落位后才把 @ 草稿交给输入框', async () => {
  let finish!: (sessionId: string | null) => void;
  const created = new Promise<string | null>((resolve) => {
    finish = resolve;
  });
  const dispatch = vi.fn();
  const preparing = prepareExternalTask(() => created, dispatch);

  expect(dispatch).not.toHaveBeenCalled();
  finish('new-session');
  await expect(preparing).resolves.toBe(true);
  expect(dispatch).toHaveBeenCalledWith({
    type: 'compose-prompt',
    text: '@',
    keepRoute: true,
  });
});

it('新会话创建失败时不把 @ 草稿误投到旧会话', async () => {
  const dispatch = vi.fn();

  await expect(prepareExternalTask(async () => null, dispatch)).resolves.toBe(false);
  expect(dispatch).not.toHaveBeenCalled();
});

it('外部目录被宿主拒绝时，原正文和重试所需目录都保留', async () => {
  const bridge = {
    call: vi.fn(async (method: string) => {
      if (method === 'session.submit') {
        throw new Error('目录不存在');
      }
      return { id: 'workspace', name: '工作空间' };
    }),
  } as unknown as HostBridge;
  const dispatch = vi.fn();
  const dispatchLive = vi.fn();
  const text = '@agent{codex|Codex} 不应丢失的正文';
  await sendLive(
    bridge,
    { ...initialState(), workspaceId: 'workspace', currentSessionId: 'parent' },
    [{ id: 'workspace', name: '工作空间' }],
    { workspaceId: 'workspace', sandboxMode: 'read-only', text, externalProject: 'D:/missing' },
    dispatch,
    dispatchLive,
  );
  expect(dispatch).toHaveBeenCalledWith({ type: 'compose-prompt', text, keepRoute: true });
  expect(dispatchLive).toHaveBeenCalledWith(
    expect.objectContaining({
      type: 'local-user',
      sessionId: 'parent',
      externalProject: 'D:/missing',
      text,
    }),
  );
});

it('从当前输入框选择外部执行者，无主模型也通过原会话提交入口下发正文与目录', async () => {
  const call = vi.fn(async (method: string, params?: unknown) => {
    if (method === 'plugin.list') {
      return [
        {
          id: '@fixture/external-agent',
          controls: ['external-agent.list', 'external-agent.binding'],
        },
      ];
    }
    if (method === 'plugin.call') {
      const pluginMethod = (params as { readonly method?: string } | undefined)?.method;
      if (pluginMethod === 'external-agent.list') {
        return {
          profiles: [
            { id: 'codex', provider: 'codex', name: 'Codex', command: 'codex', enabled: true },
          ],
        };
      }
      if (pluginMethod === 'external-agent.binding') {
        return null;
      }
    }
    if (method === 'external-agent.tasks') {
      return [];
    }
    if (method === 'session.create') {
      return { sessionId: 'parent', workspaceId: 'workspace', phase: 'idle' };
    }
    return { id: 'workspace', workspaceId: 'workspace', name: '工作空间' };
  });
  const bridge = { call } as unknown as HostBridge;
  const dispatch = vi.fn();
  const dispatchLive = vi.fn();
  const state = { ...initialState(), workspaceId: 'workspace' };
  const workspaces = [{ id: 'workspace', name: '工作空间' }];
  function Harness() {
    const flow = useExternalWorkflow({
      bridge,
      capabilities: [{ id: 'external-agent', enabled: true }],
      state,
      current: undefined,
      sessions: [],
      workspaces,
      dispatch,
      dispatchLive,
      onNativeNew: vi.fn(async () => 'parent'),
      lastInput: { text: '' },
    });
    return (
      <AppComposer
        workspaceId="workspace"
        sandboxMode="read-only"
        placement="transcript"
        recipients={flow.recipients}
        dispatch={dispatch}
        onSend={(payload) => {
          void sendLive(bridge, state, workspaces, payload, dispatch, dispatchLive);
        }}
      />
    );
  }
  render(<Harness />);
  const user = userEvent.setup();
  await waitFor(() => expect(document.querySelector('[data-composer-input]')).not.toBeNull());
  await user.click(document.querySelector('[data-composer-input]')!);
  await user.keyboard('@');
  await user.click(screen.getByRole('button', { name: '配置 Agent 运行时' }));
  expect(dispatch).toHaveBeenCalledWith({ type: 'route', route: 'plugins' });
  await user.click(await screen.findByRole('option', { name: /Codex/u }));
  /*
   * **等这枚芯片真的落进编辑器、且焦点回到输入框，再开始打字。**
   *
   * 选中执行者走的是 `setRecipient`：一次 ProseMirror 事务加一次 `focus('end')`，而
   * 编辑器是 `immediatelyRender: false` 的，事务落地与重新聚焦之间还隔着一次渲染。
   * 不等的话，紧接着的头两个按键落在那次渲染之前，**被静静吃掉**——实测是
   * 「执行任务」只剩「任务」，而屏幕上没有一处说得出为什么。
   *
   * 等的是条件不是时长：芯片出现 + 输入框是当前焦点。加一个固定 sleep 也能过，但那是
   * 把时序赌在一台机器的快慢上（`rules/coding-standards.md`：固定墙钟 sleep 不算等待）。
   */
  await waitFor(() => {
    const input = document.querySelector('[data-composer-input]');
    expect(input?.textContent).toContain('@Codex');
    expect(document.activeElement).toBe(input);
  });
  await user.keyboard('执行任务');
  // 目录那一枚芯片就是入口：这台机器（jsdom）上没有原生选择器，点它退回手输。
  await user.click(screen.getByRole('button', { name: /执行目录/u }));
  await user.type(screen.getByLabelText('外部任务执行目录'), 'D:/project');
  await user.click(document.querySelector('[data-composer-send="send"]')!);
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith('session.create', { workspaceId: 'workspace' }),
  );
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith(
      'session.submit',
      expect.objectContaining({
        sessionId: 'parent',
        text: expect.stringMatching(/^@agent\{codex\|Codex\}\s*执行任务\s*$/u),
        annotations: { '@fixture/external-agent': { project: 'D:/project' } },
        sandboxMode: 'read-only',
      }),
    ),
  );
  expect(dispatchLive).toHaveBeenCalledWith(
    expect.objectContaining({
      type: 'local-user',
      sessionId: 'parent',
      externalProject: 'D:/project',
    }),
  );
  expect(call.mock.calls.some(([method]) => method.startsWith('model.'))).toBe(false);
});
