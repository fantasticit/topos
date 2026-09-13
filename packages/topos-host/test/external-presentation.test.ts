import { expect, it } from 'vitest';
import type { SessionContext, SessionEvent } from '@topos/core';
import type { AgentEvent } from '@topos/core/protocol';
import type { ExternalTask, TaskEvent } from '@topos/plugin-external-agent';
import { createExternalPresentation } from '@/external-presentation.js';
import { readExternalHistory } from '@/external-presentation-recovery.js';

it('外部历史读取跨过 500 条分页边界并包含尾部结果', async () => {
  const cursors: number[] = [];
  const source = Array.from({ length: 502 }, (_, index) => ({
    seq: index + 1,
    event: { kind: index === 501 ? 'result' : 'state', at: index } as TaskEvent,
  }));
  const journal = {
    async read(_task: ExternalTask, after = 0) {
      cursors.push(after);
      return source.filter((row) => row.seq > after).slice(0, 500);
    },
  } satisfies Pick<import('@topos/plugin-external-agent').TaskJournal, 'read'>;
  const records = await readExternalHistory(journal, fixture().task);
  expect(records).toHaveLength(502);
  expect(records.at(-1)?.event.kind).toBe('result');
  expect(cursors).toEqual([0, 500, 502]);
});

function fixture() {
  const saved: SessionEvent[] = [];
  const emitted: AgentEvent[] = [];
  const task = {
    id: 'task',
    workspaceId: 'workspace',
    ownerSessionId: 'parent',
    delivery: 'conversation',
    profile: { provider: 'claude', name: 'Claude Code' },
    current: { id: 'turn' },
  } as ExternalTask;
  const owner = {
    log: {
      append: async (events: SessionEvent[]) => {
        saved.push(...events);
      },
      records: async () => saved.map((value) => ({ value })),
    },
  } as unknown as SessionContext;
  const options = {
    openSession: async () => owner,
    emit: (_task: ExternalTask, event: AgentEvent) => {
      emitted.push(event);
    },
  };
  const text: TaskEvent = {
    kind: 'provider',
    at: 1,
    instructionId: 'turn',
    data: { kind: 'text', messageId: 'message', text: 'VISIBLE_PARTIAL' },
  };
  const tool: TaskEvent = {
    kind: 'provider',
    at: 2,
    instructionId: 'turn',
    data: {
      kind: 'observation',
      data: { type: 'tool_use', id: 'tool', name: 'Bash', input: { command: 'list' } },
    },
  };
  const frames = () =>
    saved.flatMap((event) =>
      event.type === 'extension' && event.payload.event ? [event.payload.event as AgentEvent] : [],
    );
  return { saved, emitted, task, options, text, tool, frames };
}

it('首次执行中断后恢复已收到的正文并收束工具', async () => {
  const f = fixture();
  const first = createExternalPresentation(f.options);
  await first.observe(f.task, f.text);
  await first.observe(f.task, f.tool);
  const resumed = createExternalPresentation(f.options);
  const { current, ...rest } = f.task;
  expect(current).toBeDefined();
  await resumed.restoreFiles({ ...rest, status: 'interrupted' }, [
    { event: f.text },
    { event: f.tool },
  ]);
  expect(f.frames()).toContainEqual(
    expect.objectContaining({ type: 'tool.finished', callId: 'turn:tool', status: 'cancelled' }),
  );
  expect(JSON.stringify(f.saved)).toContain('VISIBLE_PARTIAL');
});

it('正文开始先于工具输入时，持久回放保持同一相对顺序', async () => {
  const f = fixture();
  const first = createExternalPresentation(f.options);
  await first.observe(f.task, f.text);
  await first.observe(f.task, {
    kind: 'provider',
    at: 2,
    instructionId: 'turn',
    data: {
      kind: 'observation',
      data: {
        type: 'content_block_start',
        index: 1,
        content_block: { type: 'tool_use', id: 'tool', name: 'Bash' },
      },
    },
  });
  await first.observe(f.task, {
    kind: 'provider',
    at: 3,
    instructionId: 'turn',
    data: { kind: 'text', messageId: 'message', text: '', done: true },
  });
  const order = (events: AgentEvent[]) => events.map((event) => event.type);
  expect(order(f.frames())[0]).toBe(order(f.emitted)[0]);
});

it('生成工具入参期间取消也会收束等待中的工具', async () => {
  const f = fixture();
  const first = createExternalPresentation(f.options);
  await first.observe(f.task, {
    kind: 'provider',
    at: 2,
    instructionId: 'turn',
    data: {
      kind: 'observation',
      data: {
        type: 'content_block_start',
        index: 1,
        content_block: { type: 'tool_use', id: 'tool', name: 'Bash' },
      },
    },
  });
  await first.observe(f.task, {
    kind: 'result',
    at: 3,
    instructionId: 'turn',
    data: { status: 'cancelled' },
  });
  await first.complete(f.task);
  expect(f.frames()).toContainEqual(
    expect.objectContaining({ type: 'tool.finished', callId: 'turn:tool', status: 'cancelled' }),
  );
});

it('中断恢复不会把旧版已投递轮次再次生成为取消消息', async () => {
  const f = fixture();
  f.saved.push({
    type: 'extension',
    extType: 'topos.external-agent.result',
    at: 0,
    payload: {
      taskId: f.task.id,
      instructionId: 'old-turn',
      delivery: 'conversation',
      status: 'completed',
      bodyText: 'ALREADY_DELIVERED_BODY',
      agentName: 'Claude Code',
    },
  });
  const { current, ...rest } = f.task;
  expect(current).toBeDefined();
  await createExternalPresentation(f.options).restoreFiles({ ...rest, status: 'interrupted' }, [
    {
      event: {
        kind: 'provider',
        at: 0,
        instructionId: 'old-turn',
        data: { kind: 'text', text: 'ALREADY_DELIVERED_BODY' },
      },
    },
    { event: f.text },
  ]);
  expect(JSON.stringify(f.frames())).not.toContain('ALREADY_DELIVERED_BODY');
  expect(JSON.stringify(f.frames())).toContain('VISIBLE_PARTIAL');
});

it('外部轮次启动即有身份，只有思考分片也实时呈现并在取消时收束', async () => {
  const f = fixture();
  const presentation = createExternalPresentation(f.options);
  await presentation.observe(f.task, { kind: 'input', at: 1, instructionId: 'turn', text: 'TASK' });
  expect(JSON.stringify(f.emitted)).toContain('Claude Code');
  await presentation.observe(f.task, {
    kind: 'provider',
    at: 2,
    instructionId: 'turn',
    data: {
      kind: 'observation',
      data: {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'thinking_delta', thinking: 'EXTERNAL_THOUGHT' },
      },
    },
  });
  expect(f.emitted).toContainEqual(
    expect.objectContaining({
      payload: expect.objectContaining({
        channel: 'thinking',
        text: 'EXTERNAL_THOUGHT',
        done: false,
      }),
    }),
  );
  await presentation.observe(f.task, {
    kind: 'result',
    at: 3,
    instructionId: 'turn',
    data: { status: 'cancelled' },
  });
  await presentation.complete(f.task);
  expect(f.frames()).toContainEqual(
    expect.objectContaining({
      payload: expect.objectContaining({
        channel: 'thinking',
        text: 'EXTERNAL_THOUGHT',
        done: true,
        status: 'cancelled',
      }),
    }),
  );
});

it('旧轮次思考从原始观察恢复，重复打开不重复补录', async () => {
  const f = fixture();
  const history = [
    {
      event: {
        kind: 'provider',
        at: 2,
        instructionId: 'turn',
        data: {
          kind: 'observation',
          data: {
            type: 'content_block_delta',
            delta: { type: 'thinking_delta', thinking: 'RECOVERED_THOUGHT' },
          },
        },
      } as TaskEvent,
    },
  ];
  const presentation = createExternalPresentation(f.options);
  const task = { ...f.task, status: 'completed' as const };
  await presentation.restoreFiles(task, history);
  const count = f
    .frames()
    .filter(
      (event) =>
        event.type === '$unknown' && (event.payload as { channel?: string }).channel === 'thinking',
    ).length;
  expect(count).toBe(1);
  await presentation.restoreFiles(task, history);
  expect(
    f
      .frames()
      .filter(
        (event) =>
          event.type === '$unknown' &&
          (event.payload as { channel?: string }).channel === 'thinking',
      ),
  ).toHaveLength(1);
});

it('仅启动身份后宿主中断，恢复也冻结初始空消息', async () => {
  const f = fixture();
  const presentation = createExternalPresentation(f.options);
  await presentation.observe(f.task, { kind: 'input', at: 1, instructionId: 'turn', text: 'TASK' });
  await presentation.restoreFiles({ ...f.task, status: 'interrupted' }, []);
  expect(f.frames()).toContainEqual(
    expect.objectContaining({
      payload: expect.objectContaining({
        messageId: 'turn:__topos_state',
        done: true,
        replace: true,
        status: 'cancelled',
      }),
    }),
  );
});

it('外部 Agent 上报的用量进入所属会话的模型与运行账本', async () => {
  const f = fixture();
  const presentation = createExternalPresentation(f.options);
  await presentation.observe(f.task, {
    kind: 'input',
    at: 1_000,
    instructionId: 'turn',
    text: 'TASK',
  });
  await presentation.observe(f.task, {
    kind: 'result',
    at: 1_460,
    instructionId: 'turn',
    data: {
      status: 'completed',
      usage: {
        inputTokens: 130,
        outputTokens: 70,
        cachedInputTokens: 20,
        cacheWriteInputTokens: 10,
      },
    },
  });
  await presentation.complete(f.task);

  expect(f.saved).toContainEqual({
    type: 'run.model',
    runId: 'turn',
    model: 'Claude Code',
    at: 1_000,
  });
  expect(f.saved).toContainEqual({
    type: 'run.settled',
    runId: 'turn',
    status: 'ok',
    steps: 1,
    at: 1_460,
    usage: {
      inputTokens: 100,
      outputTokens: 70,
      cacheReadTokens: 20,
      cacheWriteTokens: 10,
      turns: 1,
      wallMs: 460,
    },
  });
});

it('提供方没有上报用量时不伪造零消耗运行', async () => {
  const f = fixture();
  const presentation = createExternalPresentation(f.options);
  await presentation.observe(f.task, { kind: 'input', at: 1, instructionId: 'turn', text: 'TASK' });
  await presentation.observe(f.task, {
    kind: 'result',
    at: 2,
    instructionId: 'turn',
    data: { status: 'completed' },
  });
  await presentation.complete(f.task);

  expect(f.saved.filter((event) => event.type === 'run.model')).toEqual([]);
  expect(f.saved.filter((event) => event.type === 'run.settled')).toEqual([]);
});

it('记账日志临时不可写时不吞掉外部 Agent 的完成结局', async () => {
  const f = fixture();
  const presentation = createExternalPresentation({
    ...f.options,
    openSession: async () =>
      ({
        log: {
          append: async () => Promise.reject(new Error('LEDGER_READ_ONLY')),
        },
      }) as unknown as SessionContext,
  });
  await presentation.observe(f.task, {
    kind: 'result',
    at: 2,
    instructionId: 'turn',
    data: {
      status: 'completed',
      usage: {
        inputTokens: 10,
        outputTokens: 2,
        cachedInputTokens: 0,
        cacheWriteInputTokens: 0,
      },
    },
  });

  await expect(presentation.complete(f.task)).resolves.toBeUndefined();
  expect(f.emitted).toContainEqual(
    expect.objectContaining({
      type: 'notice',
      level: 'warn',
      message: expect.stringContaining('LEDGER_READ_ONLY'),
    }),
  );
});
