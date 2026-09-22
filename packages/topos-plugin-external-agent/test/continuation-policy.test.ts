import { expect, it } from 'vitest';
import { continuationReason, DEFAULT_CONTINUATION_POLICY } from '@/continuation-policy.js';
import type { ExternalTask } from '@/task-types.js';

it('缺少容量按完成业务轮次数轮换，计费累计不能触发百分比阈值', () => {
  const task = {
    providerSessionId: 'native',
    turns: Array.from({ length: 12 }, (_, i) => ({
      id: String(i),
      status: 'completed',
      usage: { inputTokens: 900000 },
    })),
  } as unknown as ExternalTask;
  expect(continuationReason(task, DEFAULT_CONTINUATION_POLICY)).toBe('periodic');
  expect(
    continuationReason({ ...task, turns: task.turns!.slice(0, 1) }, DEFAULT_CONTINUATION_POLICY),
  ).toBeUndefined();
  expect(
    continuationReason({ ...task, deliveryBlocked: true }, DEFAULT_CONTINUATION_POLICY),
  ).toBeUndefined();
});

it('旧原生会话的高占用不会触发对新空会话的摘要', () => {
  const metric = {
    value: 90,
    source: 'provider',
    precision: 'reported',
    at: 1,
    instructionId: 'old',
    generation: 1,
  };
  const observation = { generation: 1, latestInput: metric, capacity: { ...metric, value: 100 } };
  const task = {
    providerSessionId: 'new',
    observation: { generation: 1 },
    turns: [
      {
        id: 'old',
        status: 'completed',
        providerSessionId: 'old',
        observation,
      },
    ],
  } as unknown as ExternalTask;
  expect(continuationReason(task, DEFAULT_CONTINUATION_POLICY)).toBeUndefined();
  expect(
    continuationReason(
      { ...task, providerSessionId: 'old', observation: { ...task.observation!, generation: 2 } },
      DEFAULT_CONTINUATION_POLICY,
    ),
  ).toBeUndefined();
  expect(
    continuationReason(
      { ...task, providerSessionId: 'old', observation: task.turns![0]!.observation! },
      DEFAULT_CONTINUATION_POLICY,
    ),
  ).toBe('capacity');
});
it('有效容量未到阈值时不额外按周期轮换，缺少容量才使用周期', () => {
  const metric = {
    value: 10,
    source: 'provider',
    precision: 'reported',
    at: 1,
    instructionId: 'last',
    generation: 1,
  };
  const observation = { generation: 1, contextUsed: metric, capacity: { ...metric, value: 100 } };
  const task = {
    providerSessionId: 'native',
    observation,
    turns: Array.from({ length: 12 }, () => ({
      status: 'completed',
      providerSessionId: 'native',
      observation,
    })),
  } as unknown as ExternalTask;
  expect(continuationReason(task, DEFAULT_CONTINUATION_POLICY)).toBeUndefined();
  const unknown = { ...observation, capacity: undefined };
  expect(
    continuationReason(
      { ...task, turns: task.turns!.map((turn) => ({ ...turn, observation: unknown as never })) },
      DEFAULT_CONTINUATION_POLICY,
    ),
  ).toBe('periodic');
});
