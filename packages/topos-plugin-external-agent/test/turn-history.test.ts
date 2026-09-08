import { expect, it } from 'vitest';
import { restoreTurnSummaries } from '@/turn-history.js';
import type { ExternalTask, TaskEvent } from '@/task-types.js';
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
