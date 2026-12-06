/**
 * **按轮执行的引擎绑定（原 P1-e 首句即绑定）。** 用户在模型菜单里选了本插件的引擎行，平台把选择
 * （`input.engine`）只交给本插件：没有绑定时落绑定（执行目录 = 工作区根、不建隔离目录），已有对话的
 * 会话也一样；按轮认领、不持有会话。换引擎时按「会话 × 引擎」各留一份任务，换回来续接原任务。
 */
import { realpath } from 'node:fs/promises';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { sessionHolderEvent, sessionHolderOf } from '@topos/core';
import type { PluginSessionEngineSelection } from '@topos/plugin-contract';
import type {
  PluginSessionAnswer,
  PluginSessionControl,
  PluginSessionInputContext,
  PluginSessionRef,
} from '@topos/plugin-node-api';

import { bindExternalSession, readExternalBinding } from '@/session-binding.js';
import { EXTERNAL_AGENT_PLUGIN_ID } from '@/session-events.js';
import type { ExternalTask } from '@/task-types.js';
import type { ExternalHostFacade } from '@/node/host-runtime.js';
import {
  createExternalSessionInputs,
  externalSessionProjection,
} from '@/node/session-input/index.js';

import { ownerSessionFixture } from '@test/node/owner-session-fixture.js';

const SESSION: PluginSessionRef = { sessionId: 'parent', workspaceId: 'workspace' };
const CODEX: PluginSessionEngineSelection = {
  engineId: 'codex',
  ref: 'codex:gpt-test',
  permission: 'ask-outside',
};
const CLAUDE: PluginSessionEngineSelection = {
  engineId: 'claude-cli',
  ref: 'claude-cli:sonnet',
  permission: 'ask-outside',
};

function control(): PluginSessionControl {
  const owned = new Set<string>();
  return {
    adopt: (session) => void owned.add(session.sessionId),
    owns: (session) => owned.has(session.sessionId),
    setPhase: () => undefined,
    ask: async (): Promise<PluginSessionAnswer> => ({ outcome: 'cancelled' }),
    // P3-A 起端口必有的权限申请（类别必填）；本用例不走审批，调到即说明路径错了。
    askPermission: async () => {
      throw new Error('本用例不申请权限');
    },
    // 协议 1.16 起端口必有的会话工具访问；本用例不取它，调到即说明路径错了。
    tools: () => {
      throw new Error('本用例不取会话工具访问');
    },
    onStop: () => () => undefined,
    publishQueue: () => undefined,
    settled: async (session) => void owned.delete(session.sessionId),
  };
}

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

async function setup() {
  const fixture = await ownerSessionFixture('engine-session');
  cleanup = fixture.close;
  // 与宿主运行时同序：先跑交付准备（等平台 start 确认），再交给直发提交器。
  const prepared: unknown[] = [];
  const submit = vi.fn(async (...args: unknown[]) => {
    const prepare = args[2] as () => Promise<unknown>;
    prepared.push(await prepare());
    return { id: 'task-1' } as unknown as ExternalTask;
  });
  const runtime = {
    ready: Promise.resolve(),
    openSession: async () => fixture.owner,
    listTasks: async () => [],
    submit,
  } as unknown as ExternalHostFacade;
  const docs = fixture.owner.workspace.process.docs;
  const inputs = createExternalSessionInputs({
    userId: 'local',
    docs,
    control: control(),
    files: undefined,
    runtime: () => runtime,
  });
  const binding = () =>
    readExternalBinding(docs, SESSION.sessionId, { userId: 'local', workspaceId: 'workspace' });
  return { fixture, inputs, docs, binding, submit, prepared };
}

function contextOf(
  engine: PluginSessionEngineSelection | undefined,
  text = '第一句',
): PluginSessionInputContext {
  return {
    session: SESSION,
    input: {
      id: 'i1',
      text,
      at: 1,
      preapproved: false,
      ...(engine === undefined ? {} : { engine }),
    },
    fromQueue: false,
    phase: 'idle',
    backlog: false,
    turn: { runId: 'turn-1' },
    transformInput: async (value: string) => value,
  };
}

const started = { type: 'session.started' as const, sessionId: 'parent', at: 1 };

describe('首句即绑定', () => {
  it('E1：新会话首句落绑定并按轮认领（不持有会话）；执行目录为工作区根', async () => {
    const { inputs, fixture, binding } = await setup();
    await fixture.owner.log.append([started]);
    const claim = await inputs.claim(contextOf(CODEX));
    expect(claim).toMatchObject({ kind: 'claimed' });
    expect(claim).not.toHaveProperty('holdSession');
    expect(await binding()).toMatchObject({
      project: await realpath(fixture.root),
      engineModel: {
        engineId: 'codex',
        ref: 'codex:gpt-test',
        model: 'gpt-test',
        permission: 'ask-outside',
      },
    });
  });

  it('E2：日志尚未落盘的新会话同样可以绑定', async () => {
    const { inputs, binding } = await setup();
    await expect(inputs.claim(contextOf(CODEX))).resolves.toMatchObject({ kind: 'claimed' });
    expect((await binding())?.engineModel?.engineId).toBe('codex');
  });

  it('E3：已有主模型对话的会话照样按轮认领并落绑定，不追加任何日志', async () => {
    const { inputs, fixture, binding } = await setup();
    await fixture.owner.log.append([started, { type: 'user.message', text: '先前的对话', at: 2 }]);
    const before = (await fixture.owner.log.records()).length;
    await expect(inputs.claim(contextOf(CODEX))).resolves.toMatchObject({ kind: 'claimed' });
    expect((await binding())?.engineModel?.engineId).toBe('codex');
    expect(await fixture.owner.log.records()).toHaveLength(before);
  });

  it('E6（插件一侧）：绑定不自写归属事实，归属只由平台按 holdSession 写一次', async () => {
    const { inputs, fixture } = await setup();
    await fixture.owner.log.append([started]);
    await inputs.claim(contextOf(CODEX));
    expect(sessionHolderOf(await fixture.owner.log.records())).toBeUndefined();
  });

  it('E7：同一空会话并发两次首句，只落一份绑定，两句都按已绑定处理', async () => {
    const { inputs, binding } = await setup();
    const claims = await Promise.all([
      inputs.claim(contextOf(CODEX, '一')),
      inputs.claim(contextOf(CODEX, '二')),
    ]);
    expect(claims.map((one) => one.kind)).toEqual(['claimed', 'claimed']);
    expect((await binding())?.engineModel?.model).toBe('gpt-test');
  });

  it('E8：已绑定会话再发一句（日志已有用户消息）直接用绑定，不再走空会话判据', async () => {
    const { inputs, fixture } = await setup();
    await inputs.claim(contextOf(CODEX));
    await fixture.owner.log.append([{ type: 'user.message', text: '第一句', at: 2 }]);
    await expect(inputs.claim(contextOf(CODEX, '第二句'))).resolves.toMatchObject({
      kind: 'claimed',
    });
  });

  it('不认识的引擎、引擎不支持的档位、引用与引擎不符：一律拒，不写绑定', async () => {
    const { inputs, binding } = await setup();
    for (const engine of [
      { ...CODEX, engineId: 'other' },
      { engineId: 'claude-cli', ref: 'claude-cli:sonnet', permission: 'read-only' as const },
      { ...CODEX, ref: 'claude-cli:sonnet' },
    ]) {
      await expect(inputs.claim(contextOf(engine))).rejects.toThrow();
    }
    expect(await binding()).toBeUndefined();
  });

  it('按轮换引擎：换出的引擎连同任务收起，换回来取回原任务续接；同一引擎换模型留在原任务', async () => {
    const { inputs, docs, binding } = await setup();
    await inputs.claim(contextOf(CODEX));
    await bindExternalSession(docs, { ...(await binding())!, taskId: 'task-codex' });

    await inputs.claim(contextOf(CLAUDE));
    expect(await binding()).toMatchObject({
      engineModel: { engineId: 'claude-cli', model: 'sonnet' },
      engines: { codex: { taskId: 'task-codex', engineModel: { model: 'gpt-test' } } },
    });
    expect(await binding()).not.toHaveProperty('taskId');
    await bindExternalSession(docs, { ...(await binding())!, taskId: 'task-claude' });

    await inputs.claim(contextOf({ ...CODEX, ref: 'codex:other' }));
    const back = await binding();
    expect(back).toMatchObject({
      taskId: 'task-codex',
      engineModel: { engineId: 'codex', model: 'other' },
      engines: { 'claude-cli': { taskId: 'task-claude' } },
    });
    expect(back?.engines).not.toHaveProperty('codex');
  });

  it('换出的引擎的任务补记绑定：不改最近一轮的引擎', async () => {
    const { inputs, docs, binding } = await setup();
    await inputs.claim(contextOf(CODEX));
    await bindExternalSession(docs, { ...(await binding())!, taskId: 'task-codex' });
    await inputs.claim(contextOf(CLAUDE));
    const switched = (await binding())!;
    await bindExternalSession(docs, {
      engine: 'external',
      userId: 'local',
      workspaceId: 'workspace',
      sessionId: 'parent',
      agent: 'stale-agent',
      project: switched.project,
      taskId: 'task-codex',
    });
    expect(await binding()).toEqual(switched);
  });

  it('引擎这一轮还在跑或平台队列里压着话：交平台排队，不换绑定', async () => {
    const { inputs, binding } = await setup();
    for (const busy of [{ phase: 'running' as const }, { backlog: true }]) {
      await expect(inputs.claim({ ...contextOf(CODEX), ...busy })).resolves.toEqual({
        kind: 'queued',
        state: {},
      });
    }
    expect(await binding()).toBeUndefined();
    await expect(
      inputs.claim({ ...contextOf(CODEX), phase: 'running', fromQueue: true }),
    ).resolves.toMatchObject({ kind: 'claimed' });
  });

  it('按轮会话里没点引擎的一句交回平台；旧的整会话持有会话里照旧认领', async () => {
    const { inputs, fixture } = await setup();
    await inputs.claim(contextOf(CODEX));
    await expect(inputs.claim(contextOf(undefined, '换回主模型'))).resolves.toEqual({
      kind: 'unclaimed',
    });
    await fixture.owner.log.append([sessionHolderEvent(EXTERNAL_AGENT_PLUGIN_ID, 3)]);
    await expect(inputs.claim(contextOf(undefined, '持有会话里的下一句'))).resolves.toMatchObject({
      kind: 'claimed',
    });
  });

  it('召唤或同伴建的旧绑定不被引擎选择改写', async () => {
    const { inputs, docs, fixture, binding } = await setup();
    await bindExternalSession(docs, {
      engine: 'external',
      userId: 'local',
      workspaceId: 'workspace',
      sessionId: 'parent',
      agent: 'codex',
      project: fixture.root,
    });
    await expect(inputs.claim(contextOf(CODEX))).rejects.toThrow();
    expect((await binding())?.engineModel).toBeUndefined();
  });

  it('没有引擎选择也没有绑定：照旧不认领，交回平台', async () => {
    const { inputs, binding } = await setup();
    await expect(inputs.claim(contextOf(undefined, '普通的一句'))).resolves.toEqual({
      kind: 'unclaimed',
    });
    expect(await binding()).toBeUndefined();
  });
});

describe('会话展示', () => {
  async function projected(setupBinding: (docs: never, root: string) => Promise<unknown>) {
    const { inputs, docs, fixture } = await setup();
    await setupBinding(docs as never, fixture.root);
    return externalSessionProjection(() => inputs).project({
      runtime: fixture.owner.workspace.process,
      userId: 'local',
      extensionSlots: { consumers: () => [] } as never,
      session: SESSION,
    });
  }

  it('模型优先绑定投 engineBinding（名为引擎显示名），还没执行时执行者也是引擎身份', async () => {
    const { inputs, fixture } = await setup();
    await inputs.claim(contextOf(CODEX));
    const result = await externalSessionProjection(() => inputs).project({
      runtime: fixture.owner.workspace.process,
      userId: 'local',
      extensionSlots: { consumers: () => [] } as never,
      session: SESSION,
    });
    expect(result).toMatchObject({
      reusable: false,
      executor: { name: 'Codex', brand: 'codex' },
      engineBinding: {
        engineId: 'codex',
        ref: 'codex:gpt-test',
        permission: 'ask-outside',
        label: 'Codex',
      },
    });
  });

  it('最近一轮是主模型答的不投 engineBinding；本插件认领的一轮收场后再投', async () => {
    const { inputs, fixture } = await setup();
    await inputs.claim(contextOf(CODEX));
    const project = () =>
      externalSessionProjection(() => inputs).project({
        runtime: fixture.owner.workspace.process,
        userId: 'local',
        extensionSlots: { consumers: () => [] } as never,
        session: SESSION,
      });
    const usage = {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      turns: 0,
      wallMs: 1,
    };
    await fixture.owner.log.append([{ type: 'run.model', runId: 'r1', model: 'm', at: 2 }]);
    expect(await project()).not.toHaveProperty('engineBinding');
    await fixture.owner.log.append([
      {
        type: 'run.settled',
        runId: 'turn-2',
        status: 'ok',
        usage,
        steps: 0,
        claimedBy: EXTERNAL_AGENT_PLUGIN_ID,
        at: 3,
      },
    ]);
    expect(await project()).toMatchObject({ engineBinding: { engineId: 'codex' } });
  });

  it('召唤与同伴建的旧绑定不投 engineBinding（输入区照旧收起）', async () => {
    const result = await projected((docs, root) =>
      bindExternalSession(docs, {
        engine: 'external',
        userId: 'local',
        workspaceId: 'workspace',
        sessionId: 'parent',
        agent: 'codex',
        project: root,
      }),
    );
    expect(result).toMatchObject({ reusable: false });
    expect(result).not.toHaveProperty('engineBinding');
  });
});

describe('档位每句可变', () => {
  it('平台确认送出后，本句的档位写回绑定；被作废的那一句不改档位', async () => {
    const { inputs, binding, submit } = await setup();
    const first = await inputs.claim(contextOf(CODEX));
    if (first.kind === 'claimed') {
      first.start();
    }
    await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    const abandoned = await inputs.claim(contextOf({ ...CODEX, permission: 'full' }, '作废'));
    if (abandoned.kind === 'claimed') {
      abandoned.abandon?.(new Error('DUPLICATE'));
    }
    await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(2));
    expect((await binding())?.engineModel?.permission).toBe('ask-outside');
    const next = await inputs.claim(contextOf({ ...CODEX, permission: 'native-auto' }, '升档'));
    if (next.kind === 'claimed') {
      next.start();
    }
    await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(3));
    await vi.waitFor(async () =>
      expect((await binding())?.engineModel?.permission).toBe('native-auto'),
    );
  });

  it('选择里带的推理强度随这一句写回绑定；不合文法的当没选，回到程序默认', async () => {
    const { inputs, binding, submit } = await setup();
    const first = await inputs.claim(contextOf({ ...CODEX, thinking: 'xhigh' }));
    if (first.kind === 'claimed') {
      first.start();
    }
    await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    await vi.waitFor(async () => expect((await binding())?.engineModel?.effort).toBe('xhigh'));
    const odd = await inputs.claim(contextOf({ ...CODEX, thinking: 'rm -rf' }, '怪档名'));
    if (odd.kind === 'claimed') {
      odd.start();
    }
    await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(2));
    await vi.waitFor(async () =>
      expect((await binding())?.engineModel).not.toHaveProperty('effort'),
    );
  });
});

describe('平台交来的上下文', () => {
  it('随这一句交给提交器，原样；没有就不带', async () => {
    const { inputs, prepared } = await setup();
    const context = [{ label: '示例来源', text: '示例上下文正文' }];
    const base = contextOf(CODEX);
    const first = await inputs.claim({ ...base, input: { ...base.input, context } });
    if (first.kind === 'claimed') {
      first.start();
    }
    await vi.waitFor(() => expect(prepared).toHaveLength(1));
    expect(prepared[0]).toMatchObject({ context });
    const second = await inputs.claim(contextOf(CODEX, '第二句'));
    if (second.kind === 'claimed') {
      second.start();
    }
    await vi.waitFor(() => expect(prepared).toHaveLength(2));
    expect(prepared[1]).not.toHaveProperty('context');
  });
});
