/**
 * 会话输入认领（U19）的平台判定：至多一个认领者、错误原样抛出、附注与私有状态只交给
 * 它的主人、声明对账与已撤销贡献不再被问到。
 */
import type { ToposPluginManifest } from '@topos/plugin-contract';
import {
  sessionInputContribution,
  type PluginIdentity,
  type PluginSessionInputClaim,
  type PluginSessionInputContext,
} from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import {
  actOnPluginSessionQueue,
  activatePlugin,
  claimPluginSessionInput,
  createPluginContributionRegistry,
  pluginSessionQueueDeclared,
  releasePluginSessionInput,
  type SessionInputClaimRequest,
} from '@/index.js';

const CONTEXT = { transformInput: async (text: string) => text };
const ONE: PluginIdentity = { id: '@fixture/one', version: '1.0.0', generation: 1 };
const TWO: PluginIdentity = { id: '@fixture/two', version: '1.0.0', generation: 1 };

function request(overrides: Partial<SessionInputClaimRequest['input']> = {}) {
  return {
    session: { sessionId: 's1', workspaceId: 'w1' },
    input: { id: 'i1', text: '一句话', at: 1, preapproved: false, ...overrides },
    fromQueue: false,
    phase: 'idle',
    backlog: false,
    turn: { runId: 'turn-1' },
    transformInput: async (text: string) => text,
  } satisfies SessionInputClaimRequest;
}

function registryWith(
  ...entries: readonly [PluginIdentity, (context: PluginSessionInputContext) => unknown][]
) {
  const registry = createPluginContributionRegistry();
  for (const [plugin, claim] of entries) {
    registry.register(
      plugin,
      'session-input',
      'main',
      sessionInputContribution({
        claim: async (context) => (await claim(context)) as PluginSessionInputClaim,
      }),
    );
  }
  return registry;
}

describe('会话输入认领', () => {
  it('没有任何认领者时直接答「未认领」，交给主模型', async () => {
    await expect(claimPluginSessionInput(undefined, request())).resolves.toEqual({
      kind: 'unclaimed',
    });
    await expect(
      claimPluginSessionInput(createPluginContributionRegistry(), request()),
    ).resolves.toEqual({ kind: 'unclaimed' });
  });

  it('唯一认领者拿到 start，平台不替它调用', async () => {
    const start = vi.fn();
    const registry = registryWith(
      [ONE, () => ({ kind: 'unclaimed' })],
      [TWO, () => ({ kind: 'claimed', start })],
    );
    const result = await claimPluginSessionInput(registry, request());
    expect(result).toMatchObject({ kind: 'claimed', plugin: TWO });
    expect(start).not.toHaveBeenCalled();
  });

  it('两个插件同时认领：整句拒收，两边都不启动并各自释放', async () => {
    const starts = [vi.fn(), vi.fn()];
    const abandons = [vi.fn(), vi.fn()];
    const registry = registryWith(
      [ONE, () => ({ kind: 'claimed', start: starts[0], abandon: abandons[0] })],
      [TWO, () => ({ kind: 'claimed', start: starts[1], abandon: abandons[1] })],
    );
    await expect(claimPluginSessionInput(registry, request())).rejects.toMatchObject({
      code: 'DUPLICATE_SESSION_INPUT_CLAIM',
    });
    expect(starts.every((start) => start.mock.calls.length === 0)).toBe(true);
    expect(abandons.every((abandon) => abandon.mock.calls.length === 1)).toBe(true);
  });

  it('点名引擎时选择与会话人格只交给拥有者；别的插件看不到，轮次标识人人都有', async () => {
    const seen = new Map<string, PluginSessionInputContext>();
    const registry = registryWith(
      [ONE, (context) => (seen.set(ONE.id, context), { kind: 'unclaimed' })],
      [TWO, (context) => (seen.set(TWO.id, context), { kind: 'claimed', start: () => {} })],
    );
    const persona = { name: '示例人格', instructions: '示例正文' };
    const context = [{ label: '示例来源', text: '示例上下文' }];
    const selection = { engineId: 'engine-a', ref: 'row-1', permission: 'ask-outside' as const };
    await claimPluginSessionInput(registry, {
      ...request(),
      input: { ...request().input, engine: { owner: TWO.id, selection, persona, context } },
    });
    expect(seen.get(TWO.id)?.input).toMatchObject({ engine: selection, persona, context });
    expect(seen.get(ONE.id)?.input).not.toHaveProperty('persona');
    expect(seen.get(ONE.id)?.input).not.toHaveProperty('context');
    expect(seen.get(ONE.id)?.input).not.toHaveProperty('engine');
    expect(seen.get(ONE.id)?.turn).toEqual({ runId: 'turn-1' });
  });

  it('认领者交回的插话入口原样交给平台；没交就没有这一格（U08）', async () => {
    const steer = vi.fn(async () => true);
    const withSteer = await claimPluginSessionInput(
      registryWith([ONE, () => ({ kind: 'claimed', start: () => {}, steer })]),
      request(),
    );
    expect(withSteer).toMatchObject({ kind: 'claimed', steer });
    const without = await claimPluginSessionInput(
      registryWith([ONE, () => ({ kind: 'claimed', start: () => {} })]),
      request(),
    );
    expect(without).not.toHaveProperty('steer');
  });

  it('会话已归属某插件时只问它：别的插件问都不问，截不走这条会话', async () => {
    const other = vi.fn(() => ({ kind: 'claimed', start: () => {} }));
    const registry = registryWith(
      [ONE, other],
      [TWO, () => ({ kind: 'claimed', start: () => {}, holdSession: true })],
    );
    const result = await claimPluginSessionInput(registry, { ...request(), heldBy: TWO.id });
    expect(result).toMatchObject({ kind: 'claimed', plugin: TWO, holdSession: true });
    expect(other).not.toHaveBeenCalled();
  });

  it('holdSession 只接受 true；别的值按提供方错误拒收', async () => {
    const registry = registryWith([
      ONE,
      () => ({ kind: 'claimed', start: () => {}, holdSession: 'yes' }),
    ]);
    await expect(claimPluginSessionInput(registry, request())).rejects.toMatchObject({
      code: 'INVALID_SESSION_INPUT_CLAIM',
    });
  });

  it('排队与认领撞在一起同样是重复认领', async () => {
    const registry = registryWith(
      [ONE, () => ({ kind: 'queued', state: {} })],
      [TWO, () => ({ kind: 'claimed', start: () => {} })],
    );
    await expect(claimPluginSessionInput(registry, request())).rejects.toMatchObject({
      code: 'DUPLICATE_SESSION_INPUT_CLAIM',
    });
  });

  it('认领者抛错原样抛给提交方，先认领的那个随之释放', async () => {
    const abandon = vi.fn();
    const registry = registryWith(
      [ONE, () => ({ kind: 'claimed', start: () => {}, abandon })],
      [
        TWO,
        () => {
          throw new Error('CLAIM_FAILED');
        },
      ],
    );
    await expect(claimPluginSessionInput(registry, request())).rejects.toThrow('CLAIM_FAILED');
    expect(abandon).toHaveBeenCalledTimes(1);
  });

  it('认领结果不在闭合三种之内：按提供方错误拒收，不当成未认领', async () => {
    const registry = registryWith([ONE, () => ({ kind: 'claimed' })]);
    await expect(claimPluginSessionInput(registry, request())).rejects.toMatchObject({
      code: 'INVALID_SESSION_INPUT_CLAIM',
    });
  });

  it('附注只交给键名对应的插件，排队状态只交回排队的那个插件', async () => {
    const seen = new Map<string, PluginSessionInputContext['input']>();
    const registry = registryWith(
      [ONE, (context) => (seen.set(ONE.id, context.input), { kind: 'unclaimed' })],
      [TWO, (context) => (seen.set(TWO.id, context.input), { kind: 'unclaimed' })],
    );
    await claimPluginSessionInput(
      registry,
      request({
        annotations: { [TWO.id]: { project: '/p' } },
        claimState: { pluginId: TWO.id, state: { step: 2 } },
      }),
    );
    expect(seen.get(ONE.id)).not.toHaveProperty('annotation');
    expect(seen.get(ONE.id)).not.toHaveProperty('state');
    expect(seen.get(ONE.id)).not.toHaveProperty('annotations');
    expect(seen.get(TWO.id)).toMatchObject({ annotation: { project: '/p' }, state: { step: 2 } });
  });

  it('只问已启用插件；已撤销的贡献不再被问到', async () => {
    const claim = vi.fn(() => ({ kind: 'claimed', start: () => {} }));
    const registry = createPluginContributionRegistry();
    const revoke = registry.register(
      ONE,
      'session-input',
      'main',
      sessionInputContribution({ claim: async () => claim() as PluginSessionInputClaim }),
    );
    await expect(claimPluginSessionInput(registry, request(), new Set())).resolves.toEqual({
      kind: 'unclaimed',
    });
    revoke();
    await expect(claimPluginSessionInput(registry, request())).resolves.toEqual({
      kind: 'unclaimed',
    });
    expect(claim).not.toHaveBeenCalled();
  });

  it('还没激活完或正在排空的那一代不被问到，也不接管队列', async () => {
    const claim = vi.fn(async () => ({ kind: 'claimed', start: () => {} }) as const);
    const registry = createPluginContributionRegistry();
    registry.beginActivation(ONE);
    registry.register(
      ONE,
      'session-input',
      'main',
      sessionInputContribution({ claim, queue: { act: async () => ({ ok: true }) } }),
    );
    await expect(claimPluginSessionInput(registry, request())).resolves.toEqual({
      kind: 'unclaimed',
    });
    expect(pluginSessionQueueDeclared(registry, ONE.id)).toBe(false);
    expect(claim).not.toHaveBeenCalled();
  });

  it('队列动作只转给声明了队列的认领者', async () => {
    const act = vi.fn(async () => ({ ok: true }));
    const registry = createPluginContributionRegistry();
    registry.register(
      ONE,
      'session-input',
      'main',
      sessionInputContribution({ claim: async () => ({ kind: 'unclaimed' }), queue: { act } }),
    );
    registry.register(
      TWO,
      'session-input',
      'main',
      sessionInputContribution({ claim: async () => ({ kind: 'unclaimed' }) }),
    );
    expect(pluginSessionQueueDeclared(registry, ONE.id)).toBe(true);
    expect(pluginSessionQueueDeclared(registry, TWO.id)).toBe(false);
    const session = { sessionId: 's1', workspaceId: 'w1' };
    await expect(
      actOnPluginSessionQueue(registry, ONE.id, session, 'remove', { id: 'q1' }, CONTEXT),
    ).resolves.toEqual({ ok: true });
    expect(act).toHaveBeenCalledWith(session, 'remove', { id: 'q1' }, CONTEXT);
    await expect(
      actOnPluginSessionQueue(registry, TWO.id, session, 'remove', { id: 'q1' }, CONTEXT),
    ).rejects.toThrow();
  });
});

describe('会话输入认领的声明对账', () => {
  const manifest: ToposPluginManifest = {
    id: ONE.id,
    version: '1.0.0',
    protocol: { major: 1, minor: 0 },
    runtime: { entry: 'dist/plugin.js' },
    capability: {
      key: 'one',
      title: '示例',
      description: '验证声明对账。',
      defaultEnabled: true,
      dependencies: [],
      requires: [],
      modelSlots: [],
    },
    declares: {
      tools: [],
      prompts: [],
      controls: [],
      surfaces: [],
      appActions: [],
      events: [],
      interceptors: [],
      backgroundServices: [],
      providedSlots: [],
      consumedSlots: [],
    },
  };
  const contribution = sessionInputContribution({ claim: async () => ({ kind: 'unclaimed' }) });

  it('声明过的认领进入注册表；未声明即整次激活拒收', async () => {
    const registry = createPluginContributionRegistry();
    const activation = await activatePlugin({
      manifest: {
        ...manifest,
        declares: { ...manifest.declares, sessionInputs: [{ id: 'main' }] },
      },
      generation: 1,
      contributionSink: registry,
      activate(registrar) {
        registrar.register('session-input', 'main', contribution);
      },
    });
    expect(activation.missingDeclarations).toEqual([]);
    expect(registry.list('session-input')).toHaveLength(1);
    await activation.revoke();

    await expect(
      activatePlugin({
        manifest,
        generation: 1,
        activate(registrar) {
          registrar.register('session-input', 'main', contribution);
        },
      }),
    ).rejects.toMatchObject({ code: 'PLUGIN_UNDECLARED' });
  });
});

describe('平台收回会话（召唤由平台取消时）', () => {
  it('只交给指名的那一个插件，别的插件的收回一次都不调', async () => {
    const registry = createPluginContributionRegistry();
    const mine = vi.fn(async () => undefined);
    const other = vi.fn(async () => undefined);
    registry.register(ONE, 'session-input', 'main', {
      claim: async () => ({ kind: 'unclaimed' }),
      release: mine,
    });
    registry.register(TWO, 'session-input', 'main', {
      claim: async () => ({ kind: 'unclaimed' }),
      release: other,
    });
    const context = {
      session: { sessionId: 's1', workspaceId: 'w1' },
      reason: 'summon-cancelled' as const,
    };

    expect(await releasePluginSessionInput(registry, ONE.id, context)).toBe(true);
    expect(await releasePluginSessionInput(registry, ONE.id, context, new Set([TWO.id]))).toBe(
      false,
    );

    expect(mine).toHaveBeenCalledTimes(1);
    expect(mine).toHaveBeenCalledWith(context);
    expect(other).not.toHaveBeenCalled();
  });
});
