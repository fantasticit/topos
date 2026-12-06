/**
 * 本插件的会话输入认领（U19）与会话展示（U20）：认领路由、两段式提交、任务状态汇报与列表展示。平台一侧用假端口替身，断言落在本插件交给平台的那几次调用上。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import type {
  PluginSessionAnswer,
  PluginSessionControl,
  PluginSessionInputContext,
  PluginSessionPresenter,
  PluginSessionRef,
} from '@topos/plugin-node-api';

import { addExtraDir, readExtraDirs } from '@/extra-dirs.js';
import { bindExternalSession } from '@/session-binding.js';
import type { ExternalTask } from '@/task-types.js';
import type { ExternalHostFacade } from '@/node/host-runtime.js';
import {
  createExternalSessionInputs,
  externalSessionProjection,
} from '@/node/session-input/index.js';

import { ownerSessionFixture } from '@test/node/owner-session-fixture.js';

const SESSION: PluginSessionRef = { sessionId: 'parent', workspaceId: 'workspace' };
const CODEX_MODEL = {
  engineId: 'codex',
  ref: 'codex:gpt-test',
  model: 'gpt-test',
  permission: 'ask-outside' as const,
};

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
    tools: () => {
      throw new Error('本用例不取会话工具访问');
    },
    onStop(session, listener) {
      stops.set(session.sessionId, listener);
      return () => stops.delete(session.sessionId);
    },
    publishQueue: (session, items) => void calls.push(['publishQueue', session.sessionId, items]),
    async settled(session, settlement) {
      calls.push(['settled', session.sessionId, settlement]);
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
    turn: { runId: 'turn-1' },
    transformInput: async (value: string) => value,
    ...overrides,
  } satisfies PluginSessionInputContext;
}

/** 点了本插件引擎行的一句（按轮执行只认领这种，旧的持有会话除外）。 */
function engineContextOf(text: string) {
  const { engineId, ref, permission } = CODEX_MODEL;
  return contextOf(text, {
    input: { id: 'i1', text, at: 1, preapproved: false, engine: { engineId, ref, permission } },
  });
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

  it('新任务第一句点了引擎行：绑定的同时把输入框草稿里的附加目录收进这条会话（E8）', async () => {
    const submit = vi.fn(async (...args: unknown[]) => {
      await (args[2] as () => Promise<unknown>)();
      return taskOf();
    });
    const { inputs, docs } = await setup({ submit } as never);
    const draft = { userId: 'local', workspaceId: 'workspace' };
    await addExtraDir(docs, draft, '/opt/extra');
    const claimed = await inputs.claim(engineContextOf('第一句'));
    expect(claimed.kind).toBe('claimed');
    expect([
      await readExtraDirs(docs, { ...draft, sessionId: 'parent' }),
      await readExtraDirs(docs, draft),
    ]).toEqual([['/opt/extra'], []]);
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
      agent: 'engine:codex',
      project: fixture.root,
      engineModel: CODEX_MODEL,
    });

    const abandoned = await inputs.claim(engineContextOf('第一句'));
    expect(abandoned.kind).toBe('claimed');
    expect(sent).toEqual([]);
    if (abandoned.kind === 'claimed') {
      abandoned.abandon?.(new Error('DUPLICATE'));
    }
    await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(sent).toEqual([]);

    const claimed = await inputs.claim(engineContextOf('第二句'));
    expect(sent).toEqual([]);
    if (claimed.kind === 'claimed') {
      claimed.start();
    }
    await vi.waitFor(() => expect(sent).toEqual(['第二句']));
  });
});

describe('任务状态汇报', () => {
  it('引擎任务在跑：接管会话、队列交还平台并报相位；增量帧只推送', async () => {
    const { inputs, control, presenter } = await setup();
    inputs.observe(
      taskOf({
        queue: [{ id: 'q1', text: '展开后的正文', sourceText: '用户原文', at: 5, workId: 'w' }],
      }),
    );
    expect(control.calls).toEqual([
      ['adopt', 'parent'],
      ['publishQueue', 'parent', undefined],
      ['setPhase', 'parent', 'running', undefined],
    ]);
    inputs.observe(taskOf(), { kind: 'text', text: '增量' } as never);
    expect(presenter.calls.at(-1)?.[2]).toMatchObject({ delivery: 'live', runId: 'task-1' });
    expect(presenter.calls.at(-1)?.[1]).toEqual([
      { type: 'message.delta', channel: 'answer', text: '增量', messageId: 'task-1' },
    ]);
  });

  it('待授权时队列交还平台、相位不动；会话被别人占着时只推帧不汇报', async () => {
    const { inputs, control } = await setup();
    inputs.observe(taskOf({ status: 'awaiting-authorization' }));
    expect(control.calls).toEqual([
      ['adopt', 'parent'],
      ['publishQueue', 'parent', undefined],
    ]);
    const other = await setup();
    other.control.refuseAdopt();
    other.inputs.observe(taskOf());
    expect(other.control.calls).toEqual([['adopt', 'parent']]);
  });

  it('按轮认领的一轮：帧归平台给的轮次；任务收场先落空闲再交还平台，状态照实汇报', async () => {
    const submit = vi.fn(async (...args: unknown[]) => {
      await (args[2] as () => Promise<unknown>)();
      return taskOf();
    });
    const { inputs, docs, fixture, control, presenter } = await setup({ submit } as never);
    await bindExternalSession(docs, {
      engine: 'external',
      userId: 'local',
      workspaceId: 'workspace',
      sessionId: 'parent',
      agent: 'engine:codex',
      project: fixture.root,
      engineModel: CODEX_MODEL,
    });
    const claimed = await inputs.claim(
      contextOf('交给引擎', {
        turn: { runId: 'turn-7' },
        input: {
          id: 'i7',
          text: '交给引擎',
          at: 1,
          preapproved: false,
          engine: { engineId: 'codex', ref: CODEX_MODEL.ref, permission: 'ask-outside' },
        },
      }),
    );
    if (claimed.kind === 'claimed') {
      claimed.start();
    }
    await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    const current = { id: 'ins-1', inputId: 'i7', text: '交给引擎', workId: 'w', at: 1 };
    inputs.observe(taskOf({ current }), { kind: 'text', text: '增量' } as never);
    expect(presenter.calls.at(-1)?.[2]).toMatchObject({ runId: 'turn-7' });

    for (const [status, settlement] of [
      ['completed', 'ok'],
      ['failed', 'error'],
      ['cancelled', 'interrupted'],
    ] as const) {
      control.own('parent');
      control.calls.length = 0;
      inputs.observe(taskOf({ status, lastInstruction: current }));
      expect(control.calls.map((call) => call.slice(0, 3))).toEqual([
        ['publishQueue', 'parent', undefined],
        ['setPhase', 'parent', 'idle'],
        ['settled', 'parent', { status: settlement }],
      ]);
    }
    // 交还之后的迟到通知不把会话接管回来。
    control.calls.length = 0;
    inputs.observe(taskOf({ status: 'completed' }));
    expect(control.calls).toEqual([]);
  });
});

describe('会话展示投影', () => {
  it('固定引擎会话不可复用并投出执行者与引擎绑定；其余不投影', async () => {
    const { inputs, docs, fixture } = await setup();
    await bindExternalSession(docs, {
      engine: 'external',
      userId: 'local',
      workspaceId: 'workspace',
      sessionId: 'bound',
      agent: 'engine:codex',
      project: fixture.root,
      engineModel: CODEX_MODEL,
    });
    const projection = externalSessionProjection(() => inputs);
    const project = (sessionId: string) =>
      projection.project({
        runtime: fixture.owner.workspace.process,
        userId: 'local',
        extensionSlots: { consumers: () => [] } as never,
        session: { sessionId, workspaceId: 'workspace' },
      });
    // P0-C：固定引擎会话同时给出执行者身份（还没有执行事实时取绑定的引擎）。
    const bound = await project('bound');
    expect(bound).toMatchObject({
      reusable: false,
      executor: { brand: 'codex' },
      engineBinding: { engineId: 'codex', ref: CODEX_MODEL.ref },
    });
    expect(Object.keys(bound ?? {}).sort()).toEqual(['engineBinding', 'executor', 'reusable']);
    await expect(project('parent')).resolves.toBeUndefined();
  });
});
