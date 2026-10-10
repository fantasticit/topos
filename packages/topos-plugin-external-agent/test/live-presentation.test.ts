import { expect, it, vi } from 'vitest';
import type { SessionContext, SessionEvent } from '@topos/core';
import type { AgentEvent } from '@topos/core/protocol';
import { createExternalPresentation, type ExternalTask, type TaskEvent } from '@/index.js';
import {
  EXTERNAL_PRESENTATION_EVENT,
  EXTERNAL_RESULT_EVENT,
  externalPresentedFrameOf,
} from '@/session-events.js';

function fixture() {
  const saved: SessionEvent[] = [];
  const emitted: AgentEvent[] = [];
  const forgetFiles = vi.fn();
  const published: Array<{
    task: ExternalTask;
    instruction: string;
    paths: readonly string[];
    provenance?: 'write' | 'mention';
  }> = [];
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
  const record = async (subject: ExternalTask, events: readonly AgentEvent[]) => {
    saved.push(
      // 与平台呈现端口落盘的形状一致：一帧一条、封存 agent-events。
      ...events.map(
        (event): SessionEvent =>
          ({
            type: 'extension',
            extType: EXTERNAL_PRESENTATION_EVENT,
            at: 1,
            payload: { taskId: subject.id, instructionId: subject.current?.id },
            modelProjection: { version: 1, kind: 'none' },
            uiPresentation: { version: 1, kind: 'agent-events', events: [event] },
          }) as SessionEvent,
      ),
    );
    emitted.push(...events);
  };
  const options = {
    openSession: async () => owner,
    record,
    files: async (
      subject: ExternalTask,
      instruction: string,
      paths: readonly string[],
      provenance?: 'write' | 'mention',
    ) => {
      published.push({
        task: subject,
        instruction,
        paths,
        ...(provenance === undefined ? {} : { provenance }),
      });
      return true;
    },
    emit: (_task: ExternalTask, event: AgentEvent) => {
      emitted.push(event);
    },
    forgetFiles,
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
    saved.flatMap((event) => {
      const presented = externalPresentedFrameOf(event);
      return presented === undefined ? [] : [presented.event];
    });
  return { saved, emitted, published, forgetFiles, task, options, text, tool, frames };
}

it('把提供方正文与工具事实解释为可持久化帧，并在中断恢复时收束', async () => {
  const f = fixture();
  const first = createExternalPresentation(f.options);
  await first.observe(f.task, f.text);
  await first.observe(f.task, f.tool);

  const { current, ...rest } = f.task;
  expect(current).toBeDefined();
  await createExternalPresentation(f.options).restoreFiles({ ...rest, status: 'interrupted' }, [
    { event: f.text },
    { event: f.tool },
  ]);

  expect(f.frames()).toContainEqual(
    expect.objectContaining({ type: 'tool.finished', callId: 'turn:tool', status: 'cancelled' }),
  );
  expect(JSON.stringify(f.frames())).toContain('VISIBLE_PARTIAL');
});

it('正文先于流式工具入参时，持久事实与实时帧保持相同顺序', async () => {
  const f = fixture();
  const presentation = createExternalPresentation(f.options);
  await presentation.observe(f.task, f.text);
  await presentation.observe(f.task, {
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

  expect(f.frames().map((event) => event.type)).toEqual(f.emitted.map((event) => event.type));
});

it('生成工具入参期间取消也会收束等待中的工具', async () => {
  const f = fixture();
  const presentation = createExternalPresentation(f.options);
  await presentation.observe(f.task, {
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
  await presentation.observe(f.task, {
    kind: 'result',
    at: 3,
    instructionId: 'turn',
    data: { status: 'cancelled' },
  });
  await presentation.complete(f.task);

  expect(f.frames()).toContainEqual(
    expect.objectContaining({ type: 'tool.finished', callId: 'turn:tool', status: 'cancelled' }),
  );
});

it('中断恢复不会把已投递的旧轮次再次生成为取消消息', async () => {
  const f = fixture();
  f.saved.push({
    type: 'extension',
    extType: EXTERNAL_RESULT_EVENT,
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

it('轮次启动后只有思考分片也实时呈现，并按取消结算', async () => {
  const f = fixture();
  const presentation = createExternalPresentation(f.options);
  await presentation.observe(f.task, {
    kind: 'input',
    at: 1,
    instructionId: 'turn',
    text: 'TASK',
  });

  expect(f.emitted).toContainEqual(
    expect.objectContaining({
      payload: expect.objectContaining({
        speech: expect.objectContaining({
          messageId: 'turn:__topos_state',
          speaker: expect.objectContaining({ name: 'Claude Code' }),
          done: false,
        }),
      }),
    }),
  );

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
        speech: expect.objectContaining({
          channel: 'thinking',
          text: 'EXTERNAL_THOUGHT',
          done: false,
        }),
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

  expect(f.emitted).toContainEqual(
    expect.objectContaining({
      payload: expect.objectContaining({
        speech: expect.objectContaining({
          channel: 'thinking',
          text: 'EXTERNAL_THOUGHT',
          done: true,
          status: 'cancelled',
        }),
      }),
    }),
  );
});

it.each(['completed', 'failed', 'cancelled'] as const)(
  '%s 结算以提供方的真实指令标识回收文件提示状态',
  async (status) => {
    const f = fixture();
    const instructionId = `provider-${status}`;
    const task = {
      ...f.task,
      current: { id: instructionId },
    } as ExternalTask;
    const presentation = createExternalPresentation(f.options);
    await presentation.observe(task, {
      kind: 'result',
      at: 2,
      instructionId,
      data: { status },
    });

    await presentation.complete(task);

    expect(f.forgetFiles).toHaveBeenCalledOnce();
    expect(f.forgetFiles).toHaveBeenCalledWith(instructionId);
  },
);

it('把提供方用量换算为所属会话的模型与运行事实', async () => {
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

it('没有提供方用量时不伪造零消耗运行', async () => {
  const f = fixture();
  const presentation = createExternalPresentation(f.options);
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

it('用量账本临时不可写时不吞掉完成结局', async () => {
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
      code: 'topos.external-agent.accounting-failed',
    }),
  );
});

it('恢复思考事实幂等，并冻结只启动过的轮次身份', async () => {
  const f = fixture();
  const presentation = createExternalPresentation(f.options);
  await presentation.observe(f.task, {
    kind: 'input',
    at: 1,
    instructionId: 'turn',
    text: 'TASK',
  });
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
  const task = { ...f.task, status: 'interrupted' as const };
  await presentation.restoreFiles(task, history);
  await presentation.restoreFiles(task, history);

  const thoughts = f
    .frames()
    .filter(
      (event) =>
        event.type === '$unknown' &&
        (event.payload as { speech?: { channel?: string } }).speech?.channel === 'thinking' &&
        (event.payload as { speech?: { done?: boolean } }).speech?.done === true,
    );
  expect(thoughts).toHaveLength(1);
  expect(f.frames()).toContainEqual(
    expect.objectContaining({
      payload: expect.objectContaining({
        speech: expect.objectContaining({
          messageId: 'turn:__topos_state',
          done: true,
          status: 'cancelled',
        }),
      }),
    }),
  );
});

it('恢复文件提及时使用每轮自己的执行目录', async () => {
  const f = fixture();
  const old = { project: '/project', cwd: '/project' };
  const current = { project: '/project', cwd: '/tasks/one', isolated: true };
  const files = vi.fn(async () => true);
  const task = {
    ...f.task,
    current: undefined,
    status: 'completed' as const,
    directory: current,
    previousDirectory: old,
    turns: [{ id: 'new', directory: current }],
  } as unknown as ExternalTask;
  await createExternalPresentation({ ...f.options, files }).restoreFiles(
    task,
    ['old', 'new'].map((instructionId) => ({
      event: {
        kind: 'provider' as const,
        at: 1,
        instructionId,
        data: { kind: 'text', text: '[产物](report.md)' },
      },
    })),
  );

  expect(files).toHaveBeenCalledWith(expect.objectContaining({ directory: old }), 'old', [
    'report.md',
  ]);
  expect(files).toHaveBeenCalledWith(expect.objectContaining({ directory: current }), 'new', [
    'report.md',
  ]);
});
