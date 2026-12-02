/**
 * **P1-e 首句即绑定。** 用户在模型菜单里选了本插件的引擎行，平台把选择（`input.engine`）只交给
 * 本插件：没有绑定时以首句落绑定（执行目录 = 工作区根、不建隔离目录）并整会话持有；已有用户消息
 * 的会话一律拒，什么都不写。空会话判据对齐宿主（看有无 `user.message`，不看记录条数），
 * 对应 `slices/p1-0.md` §3 的 E1–E9。
 */
import { realpath } from 'node:fs/promises';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { sessionHolderOf } from '@topos/core';
import type { PluginSessionEngineSelection } from '@topos/plugin-contract';
import type {
  PluginSessionAnswer,
  PluginSessionControl,
  PluginSessionInputContext,
  PluginSessionRef,
} from '@topos/plugin-node-api';

import { bindExternalSession, readExternalBinding } from '@/session-binding.js';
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
  const submit = vi.fn(async (...args: unknown[]) => {
    const prepare = args[2] as () => Promise<unknown>;
    await prepare();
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
  return { fixture, inputs, docs, binding, submit };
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
  it('E1：日志只有 session.started 的新会话，首句绑定并整会话持有；执行目录为工作区根', async () => {
    const { inputs, fixture, binding } = await setup();
    await fixture.owner.log.append([started]);
    const claim = await inputs.claim(contextOf(CODEX));
    expect(claim).toMatchObject({ kind: 'claimed', holdSession: true });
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

  it('E3：已有用户消息的会话拒绝，不写绑定、不追加任何日志', async () => {
    const { inputs, fixture, binding } = await setup();
    await fixture.owner.log.append([started, { type: 'user.message', text: '先前的对话', at: 2 }]);
    const before = (await fixture.owner.log.records()).length;
    await expect(inputs.claim(contextOf(CODEX))).rejects.toThrow();
    expect(await binding()).toBeUndefined();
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
      holdSession: true,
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

  it('引擎会话里换了模型或引擎：拒绝替换', async () => {
    const { inputs } = await setup();
    await inputs.claim(contextOf(CODEX));
    await expect(inputs.claim(contextOf({ ...CODEX, ref: 'codex:other' }))).rejects.toThrow();
    await expect(
      inputs.claim(contextOf({ engineId: 'claude-cli', ref: 'claude-cli:x', permission: 'full' })),
    ).rejects.toThrow();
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
});
