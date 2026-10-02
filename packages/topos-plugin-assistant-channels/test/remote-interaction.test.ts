import type { AgentRequest } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import {
  createRemoteAnswer,
  remoteQuestionText,
  startRemoteProgress,
} from '@/remote-interaction.js';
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

describe('远程交互提示', () => {
  it('把选择题与审批请求转换成可直接回复的通道消息', () => {
    expect(
      remoteQuestionText({
        type: 'input',
        prompt: '请选择报告范围',
        choices: [
          { id: 'annual', label: '全年' },
          { id: 'quarter', label: '最近一季' },
        ],
        allowCustom: false,
      }),
    ).toContain('1. 全年\n2. 最近一季\n\n请回复序号或选项文字');
    expect(
      remoteQuestionText({
        type: 'permission',
        violation: { kind: 'network.egress', host: '127.0.0.1' },
      }),
    ).toContain('请回复“同意”或“拒绝”');
  });

  it.each([
    {
      violation: {
        kind: 'path.changed',
        access: 'write',
        approvedPath: 'C:/approved',
        currentPath: 'C:/changed',
      },
      targets: ['C:/approved', 'C:/changed'],
    },
    {
      violation: {
        kind: 'command.exact',
        shell: 'powershell',
        command: 'Write-Output 123',
        cwd: 'C:/workspace',
        sandboxMode: 'danger-full-access',
      },
      targets: ['Write-Output 123', 'C:/workspace', 'powershell'],
    },
    {
      violation: { kind: 'tool.side-effect', tool: 'external_probe', effect: 'external' },
      targets: ['external_probe'],
    },
    {
      violation: { kind: 'tool.unknown-side-effect', tool: 'unknown_probe', inputHash: 'opaque' },
      targets: ['unknown_probe'],
    },
  ] satisfies readonly {
    violation: Extract<AgentRequest, { type: 'permission' }>['violation'];
    targets: readonly string[];
  }[])('保留审批原因的实际目标：$violation.kind', ({ violation, targets }) => {
    const text = remoteQuestionText({ type: 'permission', violation });
    for (const target of targets) {
      expect(text).toContain(target);
    }
  });

  it('暂停期间不发进度，恢复后按固定间隔发送，并在停止时清理', async () => {
    vi.useFakeTimers();
    try {
      const cancel = vi.fn(async () => undefined);
      const notify = Object.assign(
        vi.fn(async () => undefined),
        { cancel },
      );
      const progress = startRemoteProgress(notify, binding, item('任务'));
      progress.pause();
      await vi.advanceTimersByTimeAsync(120_000);
      expect(notify).not.toHaveBeenCalled();
      progress.resume();
      await vi.advanceTimersByTimeAsync(120_000);
      expect(notify).toHaveBeenCalledTimes(1);
      expect(notify).toHaveBeenCalledWith(
        binding,
        expect.any(String),
        expect.stringMatching(/^reply-任务:progress:.+:1$/),
      );
      progress.stop();
      expect(cancel).toHaveBeenCalledWith(binding, 'reply-任务:progress:');
      await vi.advanceTimersByTimeAsync(240_000);
      expect(notify).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
