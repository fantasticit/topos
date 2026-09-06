import { expect, it, vi } from 'vitest';
import {
  createConnectorStore,
  type Binding,
  type Connection,
  type InboxItem,
} from '@topos/plugin-connectors';
import {
  createConnectorDispatch,
  remoteQuestionText,
  startConnectorProgress,
} from '@/connectors/dispatch.js';
import { openWorkspace, withHost } from '../support.js';

const binding: Binding = {
  id: 'b1',
  connectionId: 'c1',
  workspaceId: 'w1',
  sessionId: 'connector-b1',
  sender: 'u1',
  conversation: 'u1',
  group: false,
};
const connection = {
  id: 'c1',
  provider: 'test',
  name: '测试',
  revision: 1,
  workspaceId: 'w1',
  receive: true,
  send: true,
  allowedSenders: ['u1'],
  allowedGroups: [],
  sandboxMode: 'read-only',
  health: 'ready',
} satisfies Connection;
function item(text: string, answerRequestId = 'q1'): InboxItem {
  return {
    id: `reply-${text}`,
    connectionId: 'c1',
    bindingId: 'b1',
    purpose: 'answer',
    answerRequestId,
    message: { id: `m-${text}`, sender: 'u1', conversation: 'u1', text, group: false },
    state: 'pending',
  };
}

it('把 ask_user 的下一条连接器消息答回同一个挂起请求', async () => {
  await withHost(async (host) => {
    const notices = vi.fn(async () => undefined);
    const dispatch = createConnectorDispatch(host, notices);
    const pending = host.requests.parkInput(binding.sessionId, 'q1', {
      type: 'input',
      prompt: '需要哪一年的财报？',
    });
    expect(dispatch.pendingAnswerId?.(binding)).toBe('q1');
    await dispatch.answer?.(connection, binding, item('2026 年'));
    await expect(pending).resolves.toEqual({ outcome: 'answered', value: '2026 年' });
  });
});

it('允许用户用微信附件回答自由提问', async () => {
  await withHost(async (host) => {
    await openWorkspace(host);
    const dispatch = createConnectorDispatch(host);
    const blob = await host.process.blobs.put(Uint8Array.from([1, 2, 3]));
    const pending = host.requests.parkInput(binding.sessionId, 'media-answer', {
      type: 'input',
      prompt: '请发送参考文件。',
    });
    const answer = item('', 'media-answer');
    answer.message.attachments = [
      { locator: blob.locator, bytes: blob.bytes, mediaType: 'application/pdf', name: '参考.pdf' },
    ];

    await dispatch.answer?.(connection, binding, answer);

    await expect(pending).resolves.toEqual({
      outcome: 'answered',
      value: '@file{uploads/参考.pdf|参考.pdf}',
    });
  });
});

it('连接器会话后续再次提问时仍把问题发回原会话', async () => {
  await withHost(async (host) => {
    const notices = vi.fn(async () => undefined);
    const store = createConnectorStore(host.process.docs, host.userId);
    await store.update((state) => {
      state.bindings.push(binding);
    });
    createConnectorDispatch(host, notices);
    await host.createSession(binding.sessionId, binding.workspaceId);
    const pending = host.requests.parkInput(binding.sessionId, 'later-question', {
      type: 'input',
      prompt: '请选择产品型多维表格或分析型多维模型。',
    });

    host.emitStatus(binding.sessionId, 'needs-input');
    await vi.waitFor(() => {
      expect(notices).toHaveBeenCalledWith(
        binding,
        expect.stringContaining('请选择产品型多维表格或分析型多维模型。'),
        'request:later-question',
      );
    });

    host.answerRequest(binding.sessionId, 'later-question', {
      type: 'input',
      outcome: 'cancelled',
    });
    await pending;
  });
});

it('连接器审批只接受明确答复，并且只批准当前一次', async () => {
  await withHost(async (host) => {
    const notices = vi.fn(async () => undefined);
    const dispatch = createConnectorDispatch(host, notices);
    const pending = host.requests.parkPermission(binding.sessionId, 'p1', {
      type: 'permission',
      violation: { kind: 'host.tool', tool: 'subagent_start' },
    });
    await dispatch.answer?.(connection, binding, item('继续处理', 'p1'));
    expect(host.requests.get('p1')).not.toBeUndefined();
    expect(notices).toHaveBeenCalledWith(
      binding,
      expect.stringContaining('请明确回复“同意”或“拒绝”'),
      expect.any(String),
    );
    await dispatch.answer?.(connection, binding, item('同意', 'p1'));
    await expect(pending).resolves.toMatchObject({ decision: 'allowed-once' });
  });
});

it('选择题可用“同意”匹配明确的同意选项', async () => {
  await withHost(async (host) => {
    const dispatch = createConnectorDispatch(host);
    const pending = host.requests.parkInput(binding.sessionId, 'confirm', {
      type: 'input',
      prompt: '是否开始？',
      choices: [
        { id: 'yes', label: '同意，开始执行' },
        { id: 'no', label: '拒绝，返回修改' },
      ],
      allowCustom: true,
    });
    await dispatch.answer?.(connection, binding, item('同意', 'confirm'));
    await expect(pending).resolves.toMatchObject({ outcome: 'answered', choiceId: 'yes' });
  });
});

it('远程问题包含可直接回复的选项和操作说明', () => {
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

it('迟到回复不会答到同一会话后续出现的新问题', async () => {
  await withHost(async (host) => {
    const notices = vi.fn(async () => undefined);
    const dispatch = createConnectorDispatch(host, notices);
    const old = host.requests.parkInput(binding.sessionId, 'old', {
      type: 'input',
      prompt: '旧问题',
    });
    host.answerRequest(binding.sessionId, 'old', { type: 'input', outcome: 'cancelled' });
    await old;
    const current = host.requests.parkInput(binding.sessionId, 'current', {
      type: 'input',
      prompt: '新问题',
    });
    await dispatch.answer?.(connection, binding, item('迟到答案', 'old'));
    expect(host.requests.get('current')).not.toBeUndefined();
    host.answerRequest(binding.sessionId, 'current', { type: 'input', outcome: 'cancelled' });
    await current;
  });
});

it('长任务按固定间隔发送进度，任务结束后停止', async () => {
  vi.useFakeTimers();
  try {
    const cancel = vi.fn(async () => undefined);
    const notices = Object.assign(
      vi.fn(async () => undefined),
      { cancel },
    );
    const progress = startConnectorProgress(notices, binding, item('任务'));
    progress.pause();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(notices).not.toHaveBeenCalled();
    progress.resume();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(notices).toHaveBeenCalledTimes(1);
    expect(notices).toHaveBeenCalledWith(
      binding,
      expect.any(String),
      expect.stringMatching(/^reply-任务:progress:.+:1$/),
    );
    progress.stop();
    expect(cancel).toHaveBeenCalledWith(binding, 'reply-任务:progress:');
    await vi.advanceTimersByTimeAsync(240_000);
    expect(notices).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});
