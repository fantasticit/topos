import { assistantStore } from '@topos/plugin-assistant-channels';
import { expect, it, vi } from 'vitest';
import type { AgentRequest, ModelStreamChunk, ModelTransport } from '@topos/core';
import {
  createConnectorStore,
  type Binding,
  type Connection,
  type InboxItem,
} from '@topos/plugin-assistant-channels';
import {
  createConnectorDispatch,
  remoteQuestionText,
  startConnectorProgress,
} from '@/connectors/dispatch.js';
import { openWorkspace, provisionModel, withHost } from '../support.js';

/**
 * **这几处轮询等的是真正的异步收敛，给它一个够用的期限。**
 *
 * `vi.waitFor` 自带的期限是一秒，而本包的 `testTimeout` 是三十秒——两个数字差了一个
 * 量级，于是这个文件里等"模型第二次被调起"的那一处，在单跑时永远绿、在全仓三十个包
 * 并排跑时会随机红（实测：`expected 1 to be 2`，全仓那一轮 tests 累计 371 秒）。
 *
 * 它不是固定墙钟等待：条件一成立就往下走，长的只是**放弃之前肯等多久**。一条会随
 * 机器忙闲变色的用例，比一条没有的用例更坏——本仓没有 CI，本地这一遍是唯一的门禁，
 * 而它红过一次之后，下一次红就没人当真了。
 */
const SETTLE = { timeout: 10_000 } as const;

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
    expect(dispatch.pendingAnswerId?.(connection, binding)).toBe('q1');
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
    }, SETTLE);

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
    await dispatch.answer?.(connection, binding, item('?', 'p1'));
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
}[])('连接器保留新增审批原因的实际目标：$violation.kind', ({ violation, targets }) => {
  const text = remoteQuestionText({ type: 'permission', violation });
  for (const target of targets) {
    expect(text).toContain(target);
  }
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

/** 一个不联网的端点：说一句话就收工，让这一轮真的走到 idle。 */
function replyingTransport(): ModelTransport {
  return {
    id: 'replying',
    // eslint-disable-next-line @typescript-eslint/require-await
    async *stream(): AsyncIterable<ModelStreamChunk> {
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text: '已完成。' };
      yield { type: 'stop', reason: 'end_turn' };
      yield {
        type: 'usage',
        usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      };
    },
  };
}

/**
 * **取消提问通知用的前缀必须和入队标识落在同一个键空间里。**
 *
 * 提问按 `request:<请求号>` 入队，取消一度按 `<收件项号>:request:` 去前缀匹配——
 * 收件项号是 sha256 十六进制，两者不可能相交，于是这条取消永远是空操作。后果不是
 * 少一次清理：运行已经结束（或问题已在别处答掉）之后，那条"任务需要你补充信息"
 * 仍会照常投递到用户的外部会话里。
 *
 * 判据落在**两个真实标识的前缀关系**上，不是"cancel 被调用过"——后者在缺陷版本里
 * 同样成立。
 */
it('运行结束时取消的正是那条提问通知', async () => {
  await withHost(
    async (host) => {
      await provisionModel(host);
      await openWorkspace(host);
      const cancel = vi.fn(async (_binding: Binding, _prefix: string) => undefined);
      const notices = Object.assign(
        vi.fn(async () => undefined),
        { cancel },
      );
      const store = createConnectorStore(host.process.docs, host.userId);
      await store.update((state) => {
        state.connections.push(connection);
        state.bindings.push(binding);
      });
      const dispatch = createConnectorDispatch(host, notices);
      await host.createSession(binding.sessionId, binding.workspaceId);
      const question = host.requests.parkInput(binding.sessionId, 'q-remote', {
        type: 'input',
        prompt: '需要哪一年的财报？',
      });
      host.emitStatus(binding.sessionId, 'needs-input');
      await vi.waitFor(() => {
        expect(notices).toHaveBeenCalledWith(binding, expect.any(String), 'request:q-remote');
      }, SETTLE);
      // 问题在别处答掉了：会话回到 idle，而那条已投出的提问通知还挂在外部会话里。
      host.answerRequest(binding.sessionId, 'q-remote', { type: 'input', outcome: 'cancelled' });
      await question;
      host.emitStatus(binding.sessionId, 'idle');

      await dispatch(connection, binding, {
        id: 'inbox-1',
        connectionId: 'c1',
        bindingId: 'b1',
        purpose: 'task',
        message: { id: 'm1', sender: 'u1', conversation: 'u1', text: '任务', group: false },
        state: 'pending',
      });

      const prefixes = cancel.mock.calls.map((call) => call[1]);
      expect(prefixes.some((prefix) => 'request:q-remote'.startsWith(prefix))).toBe(true);
    },
    { transport: replyingTransport() },
  );
});

it('共享助理里排队的远程输入不能接管本地提问，实际执行后才能答复自己的问题', async () => {
  let releaseLocal!: () => void;
  let releaseRemote!: () => void;
  const localGate = new Promise<void>((resolve) => {
    releaseLocal = resolve;
  });
  const remoteGate = new Promise<void>((resolve) => {
    releaseRemote = resolve;
  });
  let calls = 0;
  const transport: ModelTransport = {
    id: 'ownership',
    async *stream() {
      calls += 1;
      await (calls === 1 ? localGate : remoteGate);
      yield { type: 'message_start', messageId: `m${calls}` };
      yield { type: 'text_delta', text: '完成' };
      yield { type: 'stop', reason: 'end_turn' };
    },
  };
  await withHost(
    async (host) => {
      await provisionModel(host);
      await openWorkspace(host);
      const profile = await assistantStore(host.process.docs, host.userId).save({
        id: 'shared',
        name: '助理',
        workspaceId: 'w1',
        sandboxMode: 'read-only',
        enabled: true,
      });
      const shared = { ...binding, sessionId: profile.sessionId };
      await host.createSession(shared.sessionId, shared.workspaceId);
      await host.submit(
        shared.sessionId,
        '本地任务',
        'read-only',
        undefined,
        undefined,
        'local-input',
      );
      await vi.waitFor(() => expect(calls).toBe(1), SETTLE);
      const localQuestion = host.requests.parkInput(shared.sessionId, 'local-q', {
        type: 'input',
        prompt: '本地问题',
      });
      host.emitStatus(shared.sessionId, 'needs-input');
      const notices = vi.fn(async () => undefined);
      const dispatch = createConnectorDispatch(host, notices);
      const task: InboxItem = { ...item('远程任务'), id: 'remote-input', purpose: 'task' };
      const sharedConnection = { ...connection, targetSessionId: shared.sessionId };
      const result = dispatch(sharedConnection, shared, task);
      try {
        await vi.waitFor(
          () => expect(host.sessions.get(shared.sessionId)?.inputQueue.length).toBe(1),
          SETTLE,
        );
        expect(dispatch.pendingAnswerId?.(sharedConnection, shared)).toBeUndefined();
        expect(
          notices.mock.calls.some((call) => (call as unknown[])[2] === 'request:local-q'),
        ).toBe(false);
        await dispatch.answer?.(sharedConnection, shared, item('同意', 'local-q'));
        expect(host.requests.get('local-q')).toBeDefined();
        host.answerRequest(shared.sessionId, 'local-q', { type: 'input', outcome: 'cancelled' });
        await localQuestion;
        releaseLocal();
        await vi.waitFor(() => expect(calls).toBe(2), SETTLE);
        const remoteQuestion = host.requests.parkInput(shared.sessionId, 'remote-q', {
          type: 'input',
          prompt: '远程问题',
        });
        host.emitStatus(shared.sessionId, 'needs-input');
        expect(dispatch.pendingAnswerId?.(sharedConnection, shared)).toBe('remote-q');
        await dispatch.answer?.(sharedConnection, shared, item('回答', 'remote-q'));
        await expect(remoteQuestion).resolves.toMatchObject({ outcome: 'answered' });
      } finally {
        releaseLocal();
        releaseRemote();
      }
      await result;
    },
    { transport },
  );
});

it('短任务直接返回结果，不发送处理中通知', async () => {
  await withHost(
    async (host) => {
      await provisionModel(host);
      await openWorkspace(host);
      const notify = vi.fn(async () => undefined);
      const dispatch = createConnectorDispatch(host, notify);
      const result = await dispatch(connection, binding, { ...item('你好'), purpose: 'task' });
      expect(result).toMatchObject({ text: '已完成。' });
      expect(notify).not.toHaveBeenCalled();
    },
    { transport: replyingTransport() },
  );
});
it('等待确认时收到新问题，取消旧请求并将消息退回任务队列', async () => {
  await withHost(async (host) => {
    const notify = Object.assign(
      vi.fn(async () => undefined),
      { cancel: vi.fn(async () => undefined) },
    );
    const dispatch = createConnectorDispatch(host, notify);
    const stopped = vi.spyOn(host, 'abortCurrentRun');
    const pending = host.requests.parkInput(binding.sessionId, 'old-confirm', {
      type: 'input',
      prompt: '是否发送？',
      choices: [
        { id: 'send', label: '发送消息' },
        { id: 'cancel', label: '取消' },
      ],
      allowCustom: false,
    });
    expect(await dispatch.answer?.(connection, binding, item('现在几点', 'old-confirm'))).toBe(
      'task',
    );
    await expect(pending).resolves.toMatchObject({ outcome: 'cancelled' });
    expect(stopped).toHaveBeenCalledWith(binding.sessionId, expect.any(String));
    expect(notify).not.toHaveBeenCalled();
  });
});

it('新任务中断正在运行的旧确认后，不回传旧任务结束提示', async () => {
  await withHost(async (host) => {
    await openWorkspace(host);
    await host.createSession(binding.sessionId, binding.workspaceId);
    let ready!: () => void;
    const started = new Promise<void>((resolve) => {
      ready = resolve;
    });
    vi.spyOn(host, 'submit').mockImplementation(async () => {
      const pending = host.requests.parkInput(binding.sessionId, 'old-confirm', {
        type: 'input',
        prompt: '是否发送？',
        allowCustom: false,
        choices: [{ id: 'send', label: '发送' }],
      });
      ready();
      await pending;
      host.emitStatus(binding.sessionId, 'idle');
      return host.sessions.get(binding.sessionId)!;
    });
    const dispatch = createConnectorDispatch(host);
    const running = dispatch(connection, binding, { ...item('旧任务'), purpose: 'task' });
    await started;
    expect(await dispatch.answer?.(connection, binding, item('新的问题', 'old-confirm'))).toBe(
      'task',
    );
    await expect(running).resolves.toMatchObject({ suppressReply: true });
  });
});

it('同一批的后续新问题不会被已经取消的确认吞掉', async () => {
  await withHost(async (host) => {
    const notify = vi.fn(async () => undefined);
    const dispatch = createConnectorDispatch(host, notify);
    const pending = host.requests.parkInput(binding.sessionId, 'old-batch', {
      type: 'input',
      prompt: '确认发送？',
      allowCustom: false,
      choices: [{ id: 'send', label: '发送' }],
    });
    expect(await dispatch.answer?.(connection, binding, item('现在几点', 'old-batch'))).toBe(
      'task',
    );
    await expect(pending).resolves.toMatchObject({ outcome: 'cancelled' });
    expect(await dispatch.answer?.(connection, binding, item('再查天气', 'old-batch'))).toBe(
      'task',
    );
    expect(notify).not.toHaveBeenCalled();
    expect(await dispatch.answer?.(connection, binding, item('1', 'old-batch'))).toBeUndefined();
    expect(notify).toHaveBeenCalledTimes(1);
  });
});
