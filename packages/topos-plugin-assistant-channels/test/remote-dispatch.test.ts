import type { PlatformInputOutcome } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import { createRemoteTaskDispatch } from '@/remote-dispatch.js';
import { emptyState } from '@/store.js';
import type { AssistantProfile } from '@/assistant-store.js';
import type { Binding, Connection, InboxItem } from '@/types.js';

const binding: Binding = {
  id: 'binding',
  connectionId: 'connection',
  workspaceId: 'workspace',
  sessionId: 'session',
  sender: 'member',
  conversation: 'conversation',
  group: false,
};
const connection: Connection = {
  id: binding.connectionId,
  provider: 'fixture',
  name: '测试通道',
  revision: 1,
  workspaceId: binding.workspaceId,
  receive: true,
  send: true,
  allowedSenders: [binding.sender],
  allowedGroups: [],
  sandboxMode: 'read-only',
  health: 'ready',
};
const item: InboxItem = {
  id: 'input',
  connectionId: connection.id,
  bindingId: binding.id,
  purpose: 'task',
  state: 'pending',
  message: {
    id: 'message',
    sender: binding.sender,
    conversation: binding.conversation,
    text: '执行任务',
    group: false,
  },
};
const settled: PlatformInputOutcome = {
  seen: true,
  settled: true,
  text: '历史结果',
  attachments: [],
};

function profile(overrides: Partial<AssistantProfile> = {}): AssistantProfile {
  return {
    id: `channel-${connection.id}`,
    name: '助理',
    revision: 1,
    workspaceId: binding.workspaceId,
    sandboxMode: 'read-only',
    enabled: true,
    sessionId: binding.sessionId,
    ...overrides,
  };
}

describe('远程任务分发', () => {
  it('已结算输入直接复用结果并清理临时通知，不创建或提交会话', async () => {
    const cancelNotice = vi.fn(async () => undefined);
    const createSession = vi.fn(async () => undefined);
    const submit = vi.fn(async () => undefined);
    const dispatch = createRemoteTaskDispatch({
      routing: { read: async () => emptyState() },
      assistants: { list: async () => [profile()] },
      notify: Object.assign(
        vi.fn(async () => undefined),
        { cancel: cancelNotice },
      ),
      messages: { content: async () => '', input: async () => '' },
      port: fixturePort({ outcome: settled, createSession, submit }),
      interruptedText: '运行已中断',
    });

    await expect(dispatch(connection, binding, item)).resolves.toEqual({
      text: '历史结果',
      attachments: [],
    });
    expect(cancelNotice).toHaveBeenCalledWith(binding, `${item.id}:progress:`);
    expect(cancelNotice).toHaveBeenCalledWith(binding, 'request:');
    expect(createSession).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it('拒绝已停用或工作区漂移的助理档案', async () => {
    const dispatch = createRemoteTaskDispatch({
      routing: { read: async () => emptyState() },
      assistants: { list: async () => [profile({ enabled: false })] },
      notify: vi.fn(async () => undefined),
      messages: { content: async () => '', input: async () => '' },
      port: fixturePort({
        outcome: { seen: false, settled: false, text: '', attachments: [] },
        submit: vi.fn(async () => {
          throw new Error('不应提交已停用助理');
        }),
      }),
      interruptedText: '运行已中断',
    });

    await expect(dispatch(connection, binding, item)).rejects.toThrow('助理设置已改变');
  });
});

function fixturePort(options: {
  outcome: PlatformInputOutcome;
  createSession?: ReturnType<typeof vi.fn>;
  submit?: ReturnType<typeof vi.fn>;
}) {
  return {
    readOutcome: async () => options.outcome,
    session: () => undefined,
    createSession: options.createSession ?? vi.fn(async () => undefined),
    submit: options.submit ?? vi.fn(async () => undefined),
    listPending: () => [],
    pending: () => undefined,
    answer: () => false,
    cancel: vi.fn(),
    subscribe: vi.fn(),
  };
}
