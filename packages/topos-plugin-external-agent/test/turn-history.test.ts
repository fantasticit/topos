import { expect, it } from 'vitest';
import { restoreTurnSummaries } from '@/turn-history.js';
import type { ExternalTask, TaskEvent } from '@/task-types.js';
it('恢复已记录轮次时保留摘要投递身份、代际和原生会话，不退化为旧索引', async () => {
  const turn = {
    id: 'turn',
    text: 'INPUT',
    status: 'completed' as const,
    at: 1,
    input: { locator: 'input', bytes: 5 },
    generation: 3,
    summaryId: 'summary',
    providerSessionId: 'native',
    delivery: { status: 'completed' as const, at: 2 },
  };
  const task = { status: 'completed', task: 'INPUT', turns: [turn] } as unknown as ExternalTask;
  const restored = await restoreTurnSummaries(
    task,
    [{ event: { kind: 'input', at: 1, instructionId: 'turn', text: 'INPUT' } }],
    {
      async result() {
        return turn.input;
      },
    },
  );
  expect(restored[0]).toMatchObject({
    generation: 3,
    summaryId: 'summary',
    providerSessionId: 'native',
    delivery: turn.delivery,
  });
});
it('旧会话恢复按轮次读取提交指令，累计用量先扣历史基线', async () => {
  const events: TaskEvent[] = [
    { kind: 'submitted', at: 1, instructionId: 'one', text: 'FIRST' },
    { kind: 'input', at: 2, instructionId: 'one', text: 'FIRST_PAYLOAD' },
    { kind: 'submitted', at: 3, instructionId: 'two', text: 'SECOND' },
    { kind: 'input', at: 4, instructionId: 'two', text: 'SECOND_PAYLOAD' },
  ];
  const inputs: string[] = [];
  const turns = await restoreTurnSummaries(
    { status: 'completed', task: 'FIRST' } as ExternalTask,
    events.map((event) => ({ event })),
    {
      result: async (text) => {
        inputs.push(text);
        return { locator: text, bytes: text.length };
      },
    },
  );
  expect(turns.map((turn) => turn.text)).toEqual(['FIRST', 'SECOND']);
  expect(inputs).toEqual(['FIRST_PAYLOAD', 'SECOND_PAYLOAD']);
});

it('已有运行摘要根据持久结果恢复，缺少终态的残留执行标为中断', async () => {
  const task = {
    userId: 'user',
    id: 'task',
    ownerSessionId: 'parent',
    sessionId: 'child',
    workspaceId: 'workspace',
    profile: { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true },
    directory: { project: 'C:/workspace', cwd: 'C:/workspace' },
    permission: 'unrestricted-task',
    createdAt: 0,
    updatedAt: 0,
    revision: 1,
    queue: [],
    task: 'ORIGINAL',
    status: 'interrupted',
    turns: [
      { id: 'done', text: 'DONE', status: 'running', at: 1, input: { locator: 'one', bytes: 1 } },
      { id: 'lost', text: 'LOST', status: 'running', at: 2, input: { locator: 'two', bytes: 1 } },
    ],
  } as ExternalTask;
  const turns = await restoreTurnSummaries(
    task,
    [
      {
        event: {
          kind: 'result',
          at: 3,
          instructionId: 'done',
          data: {
            status: 'completed',
            usage: {
              inputTokens: 12,
              outputTokens: 4,
              cachedInputTokens: 0,
              cacheWriteInputTokens: 0,
            },
          },
        },
      },
    ],
    {
      result: async () => {
        throw new Error('不得重复存快照');
      },
    },
  );
  expect(turns.map((turn) => turn.status)).toEqual(['completed', 'interrupted']);
  expect(turns[0]?.usage?.inputTokens).toBe(12);
});

it('首次 submitted 无轮次标识时保留原始任务，已有摘要不被共享历史覆盖', async () => {
  const task = { task: 'ORIGINAL', status: 'completed' } as ExternalTask;
  const records = [
    { event: { kind: 'submitted', at: 1, text: 'ORIGINAL' } as TaskEvent },
    {
      event: {
        kind: 'input',
        at: 2,
        instructionId: 'first',
        text: 'SHARED_HISTORY_AND_ORIGINAL',
      } as TaskEvent,
    },
  ];
  const journal = { result: async (text: string) => ({ locator: text, bytes: text.length }) };
  const first = await restoreTurnSummaries(task, records, journal);
  expect(first[0]?.text).toBe('ORIGINAL');
  const restored = await restoreTurnSummaries({ ...task, turns: first }, records, journal);
  expect(restored[0]?.text).toBe('ORIGINAL');
});

it('旧Claude轮次的零汇总从已存消息用量恢复，重复消息只记一次', async () => {
  const task = {
    task: 'TASK',
    status: 'completed',
    profile: { provider: 'claude' },
  } as unknown as ExternalTask;
  const events: TaskEvent[] = [
    { kind: 'input', at: 1, instructionId: 'turn', text: 'TASK' },
    {
      kind: 'provider',
      at: 2,
      instructionId: 'turn',
      data: {
        kind: 'observation',
        data: {
          type: 'message_start',
          message: {
            id: 'm',
            usage: { input_tokens: 10, output_tokens: 0, cache_read_input_tokens: 20 },
          },
        },
      },
    },
    {
      kind: 'provider',
      at: 3,
      instructionId: 'turn',
      data: { kind: 'observation', data: { type: 'message_delta', usage: { output_tokens: 7 } } },
    },
    {
      kind: 'result',
      at: 4,
      instructionId: 'turn',
      data: {
        status: 'completed',
        usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteInputTokens: 0 },
      },
    },
  ];
  const turns = await restoreTurnSummaries(
    task,
    events.map((event) => ({ event })),
    { result: async (text) => ({ locator: text, bytes: text.length }) },
  );
  expect(turns[0]?.usage).toEqual({
    inputTokens: 30,
    outputTokens: 7,
    cachedInputTokens: 20,
    cacheWriteInputTokens: 0,
  });
});
