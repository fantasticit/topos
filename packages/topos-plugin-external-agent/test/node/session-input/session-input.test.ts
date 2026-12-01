/**
 * 本插件的会话输入认领（U19）与会话展示（U20）：认领路由、两段式提交、任务状态汇报、
 * 交接授权与列表展示。平台一侧用假端口替身，断言落在本插件交给平台的那几次调用上。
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
import { bindExternalSession } from '@/session-binding.js';
import type { ExternalTask, TaskAuthorization } from '@/task-types.js';
import type { ExternalHostFacade } from '@/node/host-runtime.js';
import {
  createExternalSessionInputs,
  externalSessionProjection,
} from '@/node/session-input/index.js';

import { ownerSessionFixture } from '@test/node/owner-session-fixture.js';

const SESSION: PluginSessionRef = { sessionId: 'parent', workspaceId: 'workspace' };

function fakeControl(
  answer: PluginSessionAnswer = { outcome: 'answered', choiceId: 'authorize-task' },
) {
  const owned = new Set<string>();
  const calls: unknown[][] = [];
  const stops = new Map<string, (reason: string) => void>();
  let adoptable = true;
  const control: PluginSessionControl = {
    adopt(session) {
      calls.push(['adopt', session.sessionId]);
      if (!adoptable) {
        throw Object.assign(new Error('占用'), { code: 'PLUGIN_SESSION_NOT_OWNED' });
      }
      owned.add(session.sessionId);
    },
    owns: (session) => owned.has(session.sessionId),
    setPhase: (session, phase, options) =>
      void calls.push(['setPhase', session.sessionId, phase, options]),
    async ask(session) {
      calls.push(['ask', session.sessionId]);
      return answer;
    },
    askPermission: async () => {
      throw new Error('本用例不申请权限');
    },
    onStop(session, listener) {
      stops.set(session.sessionId, listener);
      return () => stops.delete(session.sessionId);
    },
    publishQueue: (session, items) => void calls.push(['publishQueue', session.sessionId, items]),
    settled(session) {
      calls.push(['settled', session.sessionId]);
      owned.delete(session.sessionId);
    },
  };
  return {
    control,
    calls,
    stops,
    own: (sessionId: string) => owned.add(sessionId),
    refuseAdopt: () => {
      adoptable = false;
    },
  };
}

function recordingPresenter() {
  const calls: Parameters<PluginSessionPresenter['present']>[] = [];
  const presenter: PluginSessionPresenter = {
    async present(...args) {
      calls.push(args);
    },
  };
  return { presenter, calls };
}

function taskOf(overrides: Partial<ExternalTask> = {}): ExternalTask {
  return {
    id: 'task-1',
    ownerSessionId: 'parent',
    sessionId: 'parent',
    workspaceId: 'workspace',
    revision: 1,
    status: 'running',
    queue: [],
    ...overrides,
  } as unknown as ExternalTask;
}

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

async function setup(facade: Partial<ExternalHostFacade> = {}, answer?: PluginSessionAnswer) {
  const fixture = await ownerSessionFixture('session-input');
  cleanup = fixture.close;
  const control = fakeControl(answer);
  const presenter = recordingPresenter();
  const runtime = {
    ready: Promise.resolve(),
    openSession: async () => fixture.owner,
    listTasks: async () => [],
    ...facade,
  } as unknown as ExternalHostFacade;
  const inputs = createExternalSessionInputs({
    userId: 'local',
    docs: fixture.owner.workspace.process.docs,
    control: control.control,
    presenter: presenter.presenter,
    files: undefined,
    runtime: () => runtime,
  });
  return { fixture, control, presenter, inputs, docs: fixture.owner.workspace.process.docs };
}

function contextOf(text: string, overrides: Partial<PluginSessionInputContext> = {}) {
  return {
    session: SESSION,
    input: { id: 'i1', text, at: 1, preapproved: false },
    fromQueue: false,
    phase: 'idle',
    backlog: false,
    transformInput: async (value: string) => value,
    ...overrides,
  } satisfies PluginSessionInputContext;
}

describe('认领路由', () => {
  it('没有绑定、没有 @：不认领，交回平台', async () => {
    const { inputs } = await setup();
    await expect(inputs.claim(contextOf('普通的一句'))).resolves.toEqual({ kind: 'unclaimed' });
  });

  it('正文中间的 @ 与文件引用不算派发地址：不认领，交回平台', async () => {
    const { inputs } = await setup();
    await expect(inputs.claim(contextOf('请看 @agent{codex} 的说明'))).resolves.toEqual({
      kind: 'unclaimed',
    });
    await expect(inputs.claim(contextOf('@file{a.md|a.md} 总结'))).resolves.toEqual({
      kind: 'unclaimed',
    });
  });

  /*
   * P1-g：@ 派发入口已删。升级前留下的带首部地址的草稿、以及升级前排进平台队列的那一句，
   * 一律拒收（沿用既有「提交已取消」那句），不派发、不排队，也不交回平台去落主模型。
   */
  it.each([
    ['新提交（会话空闲）', { phase: 'idle' as const }],
    ['新提交（会话忙）', { phase: 'running' as const }],
    ['升级前的排队项放行', { fromQueue: true }],
  ])('升级前的 @ 首部地址——%s：拒收，不派发、不排队、不写日志', async (_name, overrides) => {
    const submitConversation = vi.fn();
    const { inputs, docs, fixture } = await setup({
      submitConversation,
    } as unknown as Partial<ExternalHostFacade>);
    await upsertExternalProfile(docs, {
      id: 'codex',
      name: 'Codex',
      provider: 'codex',
      command: 'codex',
      enabled: true,
    });
    const context = contextOf('@agent{codex|Codex} 稍后', overrides);
    await expect(inputs.claim(context)).rejects.toThrow();
    expect(submitConversation).not.toHaveBeenCalled();
    expect(await fixture.owner.log.records()).toEqual([]);
  });
});

describe('固定引擎会话的两段式认领', () => {
  it('认领时只备好交付文本；平台 start 之前不送出，abandon 即作废', async () => {
    const sent: string[] = [];
    const submit = vi.fn(async (...args: unknown[]) => {
      const prepare = args[2] as () => Promise<{ deliveredText: string }>;
      const value = await prepare();
      sent.push(value.deliveredText);
      return taskOf();
    });
    const { inputs, docs, fixture } = await setup({ submit } as never);
    await bindExternalSession(docs, {
      engine: 'external',
      userId: 'local',
      workspaceId: 'workspace',
      sessionId: 'parent',
      agent: 'codex',
      project: fixture.root,
    });

    const abandoned = await inputs.claim(contextOf('第一句'));
    expect(abandoned.kind).toBe('claimed');
    expect(sent).toEqual([]);
    if (abandoned.kind === 'claimed') {
      abandoned.abandon?.(new Error('DUPLICATE'));
    }
    await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(sent).toEqual([]);

    const claimed = await inputs.claim(contextOf('第二句'));
    expect(sent).toEqual([]);
    if (claimed.kind === 'claimed') {
      claimed.start();
    }
    await vi.waitFor(() => expect(sent).toEqual(['第二句']));
  });
});

describe('任务状态汇报', () => {
  it('固定引擎任务：接管会话、发布公开队列（用户原文）并报相位；增量帧只推送', async () => {
    const { inputs, control, presenter } = await setup();
    inputs.observe(
      taskOf({
        queue: [{ id: 'q1', text: '展开后的正文', sourceText: '用户原文', at: 5, workId: 'w' }],
      }),
    );
    expect(control.calls).toEqual([
      ['adopt', 'parent'],
      ['publishQueue', 'parent', [{ id: 'q1', text: '用户原文', at: 5 }]],
      ['setPhase', 'parent', 'running', undefined],
    ]);
    inputs.observe(taskOf(), { kind: 'text', text: '增量' } as never);
    expect(presenter.calls.at(-1)?.[2]).toMatchObject({ delivery: 'live', runId: 'task-1' });
    expect(presenter.calls.at(-1)?.[1]).toEqual([
      { type: 'message.delta', channel: 'answer', text: '增量', messageId: 'task-1' },
    ]);
  });

  it('待授权时公开队列为空、相位不动；会话被别人占着时只推帧不汇报', async () => {
    const { inputs, control } = await setup();
    inputs.observe(taskOf({ status: 'awaiting-authorization' }));
    expect(control.calls).toEqual([
      ['adopt', 'parent'],
      ['publishQueue', 'parent', []],
    ]);
    const other = await setup();
    other.control.refuseAdopt();
    other.inputs.observe(taskOf());
    expect(other.control.calls).toEqual([['adopt', 'parent']]);
  });
});

describe('交接授权', () => {
  const authorization = {
    task: taskOf({
      id: 'handoff',
      task: '检查这次改动。',
      profile: { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true },
      directory: { project: '/workspace', cwd: '/workspace', isolated: false },
    } as never),
    fingerprint: 'frozen-task',
  } as unknown as TaskAuthorization;

  it('卡片停在任务所属的对话里，只接受明确授权', async () => {
    const { inputs, control } = await setup();
    await expect(inputs.authorizeHandoff(authorization)).resolves.toBe(true);
    expect(control.calls).toContainEqual(['ask', 'parent']);
    const denied = await setup(undefined, { outcome: 'answered', choiceId: 'deny-task' });
    await expect(denied.inputs.authorizeHandoff(authorization)).resolves.toBe(false);
  });

  it('接管不到所属会话时不授权，也不提问', async () => {
    const { inputs, control } = await setup();
    control.refuseAdopt();
    await expect(inputs.authorizeHandoff(authorization)).resolves.toBe(false);
    expect(control.calls.some((call) => call[0] === 'ask')).toBe(false);
  });
});

describe('会话展示投影', () => {
  it('对话任务的委派会话隐藏；固定引擎会话不可复用；其余不投影', async () => {
    const { inputs, docs, fixture } = await setup({
      listTasks: async () => [taskOf({ delivery: 'conversation', sessionId: 'delegated' })],
    } as never);
    await bindExternalSession(docs, {
      engine: 'external',
      userId: 'local',
      workspaceId: 'workspace',
      sessionId: 'bound',
      agent: 'codex',
      project: fixture.root,
    });
    const projection = externalSessionProjection(() => inputs);
    const project = (sessionId: string) =>
      projection.project({
        runtime: fixture.owner.workspace.process,
        userId: 'local',
        extensionSlots: { consumers: () => [] } as never,
        session: { sessionId, workspaceId: 'workspace' },
      });
    await expect(project('delegated')).resolves.toEqual({ hidden: true });
    // P0-C：固定引擎会话同时给出执行者身份（还没有执行事实时取绑定档案）。
    const bound = await project('bound');
    expect(bound).toMatchObject({ reusable: false, executor: { brand: 'codex' } });
    expect(Object.keys(bound ?? {}).sort()).toEqual(['executor', 'reusable']);
    await expect(project('parent')).resolves.toBeUndefined();
  });

  it('任务索引读不出时不隐藏，下一次再读', async () => {
    const listTasks = vi
      .fn()
      .mockRejectedValueOnce(new Error('INDEX_UNAVAILABLE'))
      .mockResolvedValue([taskOf({ delivery: 'conversation', sessionId: 'delegated' })]);
    const { inputs } = await setup({ listTasks } as never);
    const session = { sessionId: 'delegated', workspaceId: 'workspace' };
    await expect(inputs.isDelegated(session)).resolves.toBe(false);
    await expect(inputs.isDelegated(session)).resolves.toBe(true);
  });
});
