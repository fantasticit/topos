import type { AgentRequest } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import { createRemoteAnswer } from '@/remote-interaction.js';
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
  id: 'connection',
  provider: 'fixture',
  name: '测试通道',
  revision: 1,
  workspaceId: 'workspace',
  receive: true,
  send: true,
  allowedSenders: ['member'],
  allowedGroups: [],
  sandboxMode: 'read-only',
  health: 'ready',
};
function item(text: string): InboxItem {
  return {
    id: `reply-${text}`,
    connectionId: connection.id,
    bindingId: binding.id,
    purpose: 'answer',
    answerRequestId: 'request',
    state: 'pending',
    message: {
      id: `message-${text}`,
      sender: binding.sender,
      conversation: binding.conversation,
      text,
      group: false,
    },
  };
}

describe('远程交互回复', () => {
  it('明确选项交给平台回答，无法匹配时要求澄清', async () => {
    const request: AgentRequest = {
      type: 'input',
      prompt: '是否执行？',
      choices: [
        { id: 'yes', label: '同意，开始执行' },
        { id: 'no', label: '拒绝，返回修改' },
      ],
      allowCustom: false,
    };
    const answer = vi.fn(() => true);
    const notify = vi.fn(async () => undefined);
    const remote = createRemoteAnswer({
      port: {
        pending: () => ({ id: 'request', sessionId: binding.sessionId, request }),
        answer,
        cancel: vi.fn(),
      },
      notify,
      activeProgress: new Map(),
      runs: new Map(),
      owns: () => true,
      messageContent: async (_binding, input) => input.message.text,
      questionText: () => '请重试',
    });

    await remote(connection, binding, item('?'));
    expect(notify).toHaveBeenCalledWith(
      binding,
      expect.stringContaining('回复未匹配'),
      expect.any(String),
    );
    await remote(connection, binding, item('同意'));
    expect(answer).toHaveBeenCalledWith(binding.sessionId, 'request', {
      type: 'input',
      outcome: 'answered',
      value: '同意，开始执行',
      choiceId: 'yes',
    });
  });

  it('新任务只通过平台取消旧交互，不解释宿主队列', async () => {
    const cancel = vi.fn();
    const run = { superseded: false };
    const progress = { stop: vi.fn(), pause: vi.fn(), resume: vi.fn() };
    const remote = createRemoteAnswer({
      port: {
        pending: () => ({
          id: 'request',
          sessionId: binding.sessionId,
          request: {
            type: 'input',
            prompt: '确认发送？',
            choices: [{ id: 'send', label: '发送' }],
            allowCustom: false,
          },
        }),
        answer: vi.fn(() => true),
        cancel,
      },
      notify: async () => undefined,
      activeProgress: new Map([[binding.sessionId, progress]]),
      runs: new Map([[binding.sessionId, run]]),
      owns: () => true,
      messageContent: async () => '现在几点',
      questionText: () => '',
    });

    await expect(remote(connection, binding, item('现在几点'))).resolves.toBe('task');
    expect(run.superseded).toBe(true);
    expect(progress.stop).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledWith(binding.sessionId);
  });
});
