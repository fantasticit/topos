/**
 * 对话任务的**收场那一半**（`session-input/conversation.ts`）。`@` 直接调度的认领入口已删（D01），
 * 对话任务只来自交接与团队成员；这里验证它们的跟踪仍然成立：
 *
 * - 恢复后明确继续交接的任务接管会话并报 running；普通任务不接管；
 * - 所有任务都停下，才报 idle 并 `settled`；任务失败的原因随 idle 报给平台；
 * - 用户按停止：撤掉在跑的任务并等它们落定，收场时标「已取消」；
 * - 不是对话任务、或工作区对不上的通知一律不理。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PluginSessionAnswer, PluginSessionControl } from '@topos/plugin-node-api';

import type { ExternalTask } from '@/task-types.js';
import type { ExternalHostFacade } from '@/node/host-runtime.js';
import { createExternalSessionInputContext } from '@/node/session-input/context.js';
import { createConversationInputs } from '@/node/session-input/conversation.js';

import { ownerSessionFixture } from '@test/node/owner-session-fixture.js';

const CHAIN = { rootId: 'root', depth: 1 };

function fakeControl() {
  const owned = new Set<string>();
  const calls: unknown[][] = [];
  const stops = new Map<string, (reason: string) => void>();
  const control: PluginSessionControl = {
    adopt(session) {
      calls.push(['adopt', session.sessionId]);
      owned.add(session.sessionId);
    },
    owns: (session) => owned.has(session.sessionId),
    setPhase: (session, phase, options) =>
      void calls.push(['setPhase', session.sessionId, phase, options]),
    ask: async (): Promise<PluginSessionAnswer> => ({ outcome: 'cancelled' }),
    askPermission: async () => {
      throw new Error('本用例不申请权限');
    },
    onStop(session, listener) {
      stops.set(session.sessionId, listener);
      return () => stops.delete(session.sessionId);
    },
    publishQueue: () => undefined,
    settled(session) {
      calls.push(['settled', session.sessionId]);
      owned.delete(session.sessionId);
    },
  };
  return { control, calls, stops };
}

function taskOf(overrides: Partial<ExternalTask> = {}): ExternalTask {
  return {
    id: 'task-1',
    ownerSessionId: 'parent',
    sessionId: 'parent--external-1',
    workspaceId: 'workspace',
    delivery: 'conversation',
    revision: 1,
    status: 'running',
    queue: [],
    ...overrides,
  } as unknown as ExternalTask;
}

/** 恢复后明确继续交接的那一类任务（指令带接力链）。 */
const handoff = (overrides: Partial<ExternalTask> = {}) =>
  taskOf({ current: { chain: CHAIN }, ...overrides } as unknown as Partial<ExternalTask>);

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

async function setup() {
  const fixture = await ownerSessionFixture('conversation-input');
  const control = fakeControl();
  const runtime = {
    ready: Promise.resolve(),
    openSession: async () => fixture.owner,
    listTasks: async () => [],
    cancelTask: vi.fn(async () => undefined),
    waitTask: vi.fn(async () => undefined),
  } as unknown as ExternalHostFacade;
  const inputs = createConversationInputs(
    createExternalSessionInputContext({
      userId: 'local',
      docs: fixture.owner.workspace.process.docs,
      control: control.control,
      presenter: { present: async () => undefined },
      files: undefined,
      runtime: () => runtime,
    }),
  );
  cleanup = async () => {
    await inputs.quiesce();
    await fixture.close();
  };
  return { control, inputs, runtime };
}

const phases = (calls: readonly unknown[][]) =>
  calls.filter(([kind]) => kind === 'setPhase' || kind === 'settled');

describe('交接任务的接管与收场', () => {
  it('普通对话任务不接管；继续交接的任务接管会话并报 running，停下才 idle 并 settled', async () => {
    const { inputs, control } = await setup();

    inputs.observe(taskOf());
    expect(control.calls.some(([kind]) => kind === 'adopt')).toBe(false);

    inputs.observe(handoff());
    expect(control.calls).toContainEqual(['adopt', 'parent']);
    expect(phases(control.calls)).toEqual([['setPhase', 'parent', 'running', undefined]]);
    expect(control.stops.has('parent')).toBe(true);

    inputs.observe(handoff({ revision: 2, status: 'completed' }));
    expect(phases(control.calls).slice(-2)).toEqual([
      ['setPhase', 'parent', 'idle', { error: undefined, cancelled: false }],
      ['settled', 'parent'],
    ]);
  });

  it('任务以失败告终时，原因随 idle 报给平台', async () => {
    const { inputs, control } = await setup();
    inputs.observe(handoff());

    inputs.observe(handoff({ revision: 2, status: 'failed', error: '进程退出' }));

    expect(phases(control.calls)).toContainEqual([
      'setPhase',
      'parent',
      'idle',
      { error: '进程退出', cancelled: false },
    ]);
  });
});

describe('停止', () => {
  it('撤掉在跑的任务并等它落定；任务停下后收场标「已取消」', async () => {
    const { inputs, control, runtime } = await setup();
    inputs.observe(handoff());

    control.stops.get('parent')?.('用户停止');

    await vi.waitFor(() =>
      expect(runtime.cancelTask).toHaveBeenCalledWith('task-1', 'parent', 'workspace'),
    );
    await vi.waitFor(() => expect(runtime.waitTask).toHaveBeenCalled());
    expect(phases(control.calls).some(([kind]) => kind === 'settled')).toBe(false);

    inputs.observe(handoff({ revision: 2, status: 'cancelled' }));
    await vi.waitFor(() =>
      expect(phases(control.calls).slice(-2)).toEqual([
        ['setPhase', 'parent', 'idle', { error: undefined, cancelled: true }],
        ['settled', 'parent'],
      ]),
    );
  });
});

describe('通知过滤', () => {
  it('不是对话任务、或工作区对不上时不理；增量帧不改相位', async () => {
    const { inputs, control } = await setup();
    inputs.observe(handoff());
    const before = phases(control.calls).length;

    inputs.observe(handoff({ delivery: 'direct' } as unknown as Partial<ExternalTask>));
    inputs.observe(handoff({ workspaceId: 'other' }));
    inputs.observe(handoff(), { type: 'text', text: '增量' } as never);

    expect(phases(control.calls)).toHaveLength(before);
  });
});
