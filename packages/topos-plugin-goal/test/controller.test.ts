import { expect, it } from 'vitest';
import { createGoalController } from '@/controller.js';
import type { GoalStore, GoalState } from '@/types.js';
import type { PluginAgentAccess, PlatformInputOutcome } from '@topos/plugin-node-api';
function fixture() {
  let saved: GoalState | null = null;
  const inputs: Array<{ inputId?: string }> = [];
  const store: GoalStore = {
    read: async () => (saved === null ? null : structuredClone(saved)),
    write: async (value) => {
      saved = structuredClone(value);
    },
  };
  let phase = 'idle';
  let activeInputId: string | undefined;
  let cancellations = 0;
  let outcome: PlatformInputOutcome = { seen: true, settled: false, text: '', attachments: [] };
  const agent = {
    session: () => ({ workspaceId: 'w', phase, activeInputId, hasPendingInput: false }),
    listPending: () => [],
    submit: async (input: { inputId?: string }) => {
      inputs.push(input);
      activeInputId = input.inputId;
      phase = 'running';
      outcome = { seen: true, settled: false, text: '', attachments: [] };
    },
    readInputOutcome: async () => outcome,
    cancel: () => {
      cancellations++;
      phase = 'idle';
    },
  } as unknown as PluginAgentAccess;
  const controller = createGoalController(store, agent, { workspaceId: 'w', sessionId: 's' });
  return {
    controller,
    inputs,
    cancelled: () => cancellations,
    ordinaryInput: () => {
      activeInputId = 'ordinary';
    },
    read: () => saved!,
    idle: () => {
      phase = 'idle';
    },
    settle: (knownUsage = true) => {
      phase = 'idle';
      outcome = {
        seen: true,
        settled: true,
        status: 'ok',
        text: '普通正文不能裁决完成',
        attachments: [],
        ...(knownUsage
          ? { usage: { inputTokens: 4, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 } }
          : {}),
      };
    },
  };
}
it('结构化裁决与真实终态去重，暂停优先于迟到完成，不靠正文判断目标完成', async () => {
  const f = fixture();
  await f.controller.set({
    objective: '完成设计',
    maxTurns: 3,
    maxTokens: 100,
    expectedRevision: 0,
  });
  expect(f.inputs).toHaveLength(1);
  const state = f.read();
  await f.controller.verdict(state.lastInputId!, 'continue', state.generation);
  f.settle();
  await Promise.all([f.controller.tick(), f.controller.tick()]);
  expect(f.inputs).toHaveLength(2);
  expect(f.read().turns).toBe(1);
  await f.controller.pause();
  f.settle();
  await f.controller.tick();
  expect(f.inputs).toHaveLength(2);
  expect(f.read().status).toBe('paused');
});
it('重启恢复为暂停，不自动重发已接受的输入', async () => {
  const f = fixture();
  await f.controller.set({
    objective: '完成设计',
    maxTurns: 1,
    maxTokens: null,
    expectedRevision: 0,
  });
  await f.controller.recover();
  await f.controller.tick();
  expect(f.inputs).toHaveLength(1);
  expect(f.read().status).toBe('paused');
});

it('用量未知时不能把零值当作仍有预算，结构化完成只结算一次', async () => {
  const f = fixture();
  await f.controller.set({
    objective: '核对资料',
    maxTurns: null,
    maxTokens: 100,
    expectedRevision: 0,
  });
  const first = f.read();
  await f.controller.verdict(first.lastInputId!, 'continue', first.generation);
  f.settle(false);
  await f.controller.tick();
  expect(f.read().status).toBe('limit-reached');
  expect(f.read().tokens).toBeNull();
  expect(f.inputs).toHaveLength(1);
  await f.controller.tick();
  expect(f.read().turns).toBe(1);
});
it('普通正文不判完成，缺少结构化裁决后保持暂停', async () => {
  const f = fixture();
  await f.controller.set({
    objective: '核对资料',
    maxTurns: 3,
    maxTokens: null,
    expectedRevision: 0,
  });
  f.settle();
  await f.controller.tick();
  expect(f.read().status).toBe('paused');
  expect(f.read().reason).toBe('verdict-missing');
  expect(f.inputs).toHaveLength(1);
});

it('用户完成目标后不再追加轮次，迟到裁决不能重新激活目标', async () => {
  const f = fixture();
  const active = await f.controller.set({
    objective: '核对资料',
    maxTurns: null,
    maxTokens: null,
    expectedRevision: 0,
  });
  await f.controller.complete();
  expect(f.read().status).toBe('completed');
  expect(f.cancelled()).toBe(1);
  f.settle();
  await f.controller.tick();
  expect(f.inputs).toHaveLength(1);
  await expect(
    f.controller.verdict(active!.lastInputId!, 'continue', active!.generation),
  ).rejects.toThrow();
  expect(f.read().status).toBe('completed');
});

it('完成目标不取消同一任务中后续的普通输入', async () => {
  const f = fixture();
  await f.controller.set({
    objective: '核对资料',
    maxTurns: null,
    maxTokens: null,
    expectedRevision: 0,
  });
  f.ordinaryInput();
  await f.controller.complete();
  expect(f.read().status).toBe('completed');
  expect(f.cancelled()).toBe(0);
});
