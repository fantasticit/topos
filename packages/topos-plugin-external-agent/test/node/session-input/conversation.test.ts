/**
 * 对话里 `@` 直接调度外部 Agent 的**收场那一半**（`session-input/conversation.ts`）：
 *
 * - 平台 `start` 之后才送出：先把用户原话记进对话日志，再按地址提交任务；
 * - 任务在跑时报 running；所有任务都停下、所有提交都落定，才报 idle 并 `settled`；
 * - 提交失败时只推一条提醒帧（不落盘），并把原因随 idle 报给平台；
 * - 用户按停止：撤掉在跑的任务并等它们落定，收场时标「已取消」；
 * - 插件收场（quiesce）：中止在途提交并等它落定，晚到的任务当场撤掉；
 * - 不是对话任务、或工作区对不上的通知一律不理；恢复后的接力任务重新接管会话。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import type {
  PluginSessionAnswer,
  PluginSessionControl,
  PluginSessionInputContext,
  PluginSessionPresenter,
  PluginSessionRef,
} from '@topos/plugin-node-api';

import { upsertExternalProfile } from '@/config.js';
import type { ExternalTask } from '@/task-types.js';
import type { ExternalHostFacade } from '@/node/host-runtime.js';
import { parseAgentAddress } from '@/conversation.js';
import { createExternalSessionInputContext } from '@/node/session-input/context.js';
import { createConversationInputs } from '@/node/session-input/conversation.js';

import { ownerSessionFixture } from '@test/node/owner-session-fixture.js';

const SESSION: PluginSessionRef = { sessionId: 'parent', workspaceId: 'workspace' };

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
  return { control, calls, stops, own: (sessionId: string) => owned.add(sessionId) };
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

function contextOf(text: string): PluginSessionInputContext {
  return {
    session: SESSION,
    input: { id: 'i1', text, at: 1, preapproved: false, inputId: 'input-1' },
    fromQueue: false,
    phase: 'idle',
    backlog: false,
    transformInput: async (value: string) => value,
  };
}

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

async function setup(facade: Partial<Record<keyof ExternalHostFacade, unknown>>) {
  const fixture = await ownerSessionFixture('conversation-input');
  cleanup = fixture.close;
  const control = fakeControl();
  const presented: Parameters<PluginSessionPresenter['present']>[] = [];
  const runtime = {
    ready: Promise.resolve(),
    openSession: async () => fixture.owner,
    listTasks: async () => [],
    cancelTask: vi.fn(async () => undefined),
    waitTask: vi.fn(async () => undefined),
    appendTaskEvent: vi.fn(async () => undefined),
    ...facade,
  } as unknown as ExternalHostFacade;
  const docs = fixture.owner.workspace.process.docs;
  await upsertExternalProfile(docs, {
    id: 'codex',
    name: 'Codex',
    provider: 'codex',
    command: 'codex',
    enabled: true,
  });
  const inputs = createConversationInputs(
    createExternalSessionInputContext({
      userId: 'local',
      docs,
      control: control.control,
      presenter: {
        async present(...args) {
          presented.push(args);
        },
      },
      files: undefined,
      runtime: () => runtime,
    }),
  );
  // 收尾前先等在途提交落定，否则它还在写盘时临时目录就被删了。
  cleanup = async () => {
    await inputs.quiesce();
    await fixture.close();
  };
  // 平台在认领成立时把这条会话记给认领者。
  control.own('parent');
  return { fixture, control, presented, inputs, runtime };
}

async function started(inputs: Awaited<ReturnType<typeof setup>>['inputs'], text: string) {
  const address = parseAgentAddress(text);
  if (address === undefined) {
    throw new Error('不是 @ 调度');
  }
  const claim = await inputs.claim(contextOf(text), address);
  if (claim.kind !== 'claimed') {
    throw new Error(`没有认领：${claim.kind}`);
  }
  claim.start();
}

const phases = (calls: readonly unknown[][]) =>
  calls.filter(([kind]) => kind === 'setPhase' || kind === 'settled');

describe('送出与收场', () => {
  it('先记用户原话再按地址提交；任务在跑报 running，跑完才 idle 并 settled', async () => {
    const submitConversation = vi.fn(async (..._args: unknown[]) => taskOf());
    const { inputs, control, fixture } = await setup({ submitConversation });

    await started(inputs, '@agent{codex} 检查改动');
    await vi.waitFor(() => expect(submitConversation).toHaveBeenCalledTimes(1));
    expect(submitConversation.mock.calls[0]?.[0]).toMatchObject({
      ownerSessionId: 'parent',
      workspaceId: 'workspace',
      agent: 'codex',
      text: '检查改动',
      inputId: 'input-1',
    });
    const logged = (await fixture.owner.log.records()).map((record) => record.value);
    expect(logged).toContainEqual(
      expect.objectContaining({ type: 'user.message', text: '@agent{codex} 检查改动' }),
    );

    inputs.observe(taskOf());
    expect(phases(control.calls)).toEqual([['setPhase', 'parent', 'running', undefined]]);

    inputs.observe(taskOf({ revision: 2, status: 'completed' }));
    expect(phases(control.calls)).toEqual([
      ['setPhase', 'parent', 'running', undefined],
      ['setPhase', 'parent', 'idle', { error: undefined, cancelled: false }],
      ['settled', 'parent'],
    ]);
  });

  it('迟到的旧版本通知不覆盖新版本：已完成的任务不会被旧的 running 拉回去', async () => {
    const { inputs, control } = await setup({
      submitConversation: vi.fn(async () => taskOf({ revision: 3, status: 'completed' })),
    });

    await started(inputs, '@agent{codex} 检查');
    await vi.waitFor(() => expect(phases(control.calls).at(-1)).toEqual(['settled', 'parent']));
  });

  it('提交失败：只推一条提醒帧，并把原因随 idle 报给平台', async () => {
    const { inputs, control, presented } = await setup({
      submitConversation: vi.fn(async () => {
        throw new Error('额度用完');
      }),
    });

    await started(inputs, '@agent{codex} 检查');

    await vi.waitFor(() => expect(phases(control.calls).at(-1)).toEqual(['settled', 'parent']));
    expect(presented).toHaveLength(1);
    expect(presented[0]?.[1]).toEqual([
      expect.objectContaining({ type: 'notice', code: 'external-agent.submit-failed' }),
    ]);
    expect(presented[0]?.[2]).toMatchObject({ delivery: 'live' });
    const idle = phases(control.calls).find(([, , phase]) => phase === 'idle');
    expect(String((idle?.[3] as { error?: string }).error)).toContain('额度用完');
  });

  it('任务以失败告终时，原因随 idle 报给平台', async () => {
    const { inputs, control } = await setup({ submitConversation: vi.fn(async () => taskOf()) });
    await started(inputs, '@agent{codex} 检查');
    await vi.waitFor(() => expect(control.stops.has('parent')).toBe(true));

    inputs.observe(taskOf({ revision: 2, status: 'failed', error: '进程退出' }));

    await vi.waitFor(() =>
      expect(phases(control.calls)).toContainEqual([
        'setPhase',
        'parent',
        'idle',
        { error: '进程退出', cancelled: false },
      ]),
    );
  });
});

describe('停止', () => {
  it('撤掉在跑的任务并等它落定；任务停下后收场标「已取消」', async () => {
    const { inputs, control, runtime } = await setup({
      submitConversation: vi.fn(async () => taskOf()),
    });
    await started(inputs, '@agent{codex} 检查');
    await vi.waitFor(() => expect(control.stops.has('parent')).toBe(true));
    inputs.observe(taskOf());

    control.stops.get('parent')?.('用户停止');

    await vi.waitFor(() =>
      expect(runtime.cancelTask).toHaveBeenCalledWith('task-1', 'parent', 'workspace'),
    );
    await vi.waitFor(() => expect(runtime.waitTask).toHaveBeenCalled());
    expect(phases(control.calls).some(([kind]) => kind === 'settled')).toBe(false);

    inputs.observe(taskOf({ revision: 2, status: 'cancelled' }));
    await vi.waitFor(() =>
      expect(phases(control.calls).slice(-2)).toEqual([
        ['setPhase', 'parent', 'idle', { error: undefined, cancelled: true }],
        ['settled', 'parent'],
      ]),
    );
  });
});

describe('插件收场', () => {
  it('中止在途提交并等它落定；晚到的任务当场撤掉', async () => {
    let release!: (task: ExternalTask) => void;
    const submitConversation = vi.fn(
      () =>
        new Promise<ExternalTask>((resolve) => {
          release = resolve;
        }),
    );
    const { inputs, runtime } = await setup({ submitConversation });
    await started(inputs, '@agent{codex} 检查');
    await vi.waitFor(() => expect(submitConversation).toHaveBeenCalledTimes(1));

    let quiesced = false;
    const quiescing = inputs.quiesce().then(() => {
      quiesced = true;
    });
    await Promise.resolve();
    expect(quiesced).toBe(false);

    release(taskOf());
    await quiescing;
    expect(runtime.cancelTask).toHaveBeenCalledWith('task-1', 'parent', 'workspace');
  });
});

describe('通知过滤', () => {
  it('不是对话任务、或工作区对不上时不理', async () => {
    const { inputs, control } = await setup({ submitConversation: vi.fn(async () => taskOf()) });
    await started(inputs, '@agent{codex} 检查');
    await vi.waitFor(() => expect(control.stops.has('parent')).toBe(true));
    const before = phases(control.calls).length;

    inputs.observe(taskOf({ delivery: 'direct' } as unknown as Partial<ExternalTask>));
    inputs.observe(taskOf({ workspaceId: 'other' }));
    inputs.observe(taskOf(), { type: 'text', text: '增量' } as never);

    expect(phases(control.calls)).toHaveLength(before);
  });

  it('没有对话在跑时，恢复后的接力任务重新接管会话并报 running；普通任务不接管', async () => {
    const { inputs, control } = await setup({});
    control.control.settled(SESSION);

    inputs.observe(taskOf());
    expect(control.calls.some(([kind]) => kind === 'adopt')).toBe(false);

    inputs.observe(taskOf({ current: { chain: true } } as unknown as Partial<ExternalTask>));
    expect(control.calls).toContainEqual(['adopt', 'parent']);
    expect(phases(control.calls).at(-1)).toEqual(['setPhase', 'parent', 'running', undefined]);
    expect(control.stops.has('parent')).toBe(true);
  });
});
