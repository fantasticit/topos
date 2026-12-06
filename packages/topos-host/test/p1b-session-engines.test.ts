/**
 * P1-b 整会话执行引擎的宿主落点，穿过真实 Host 与控制面入口：
 *
 * - `session.engines.list`：遍历已启用插件的 `declares.sessionEngines`，调它们声明的列表 control，
 *   行的拥有者与引擎标识由宿主补上；一家失败只缺它自己。
 * - `session.submit` 带引擎选择：只问拥有者；没人认领即拒（`SESSION_ENGINE_UNCLAIMED`），
 *   主模型一次都不调用；已归别的插件的会话不改绑（`SESSION_ENGINE_NEEDS_NEW_SESSION`）；
 *   无归属的会话（含已有对话的）按轮认领、不写归属，只有认领者要求持有时归属事实恰好一条。
 *
 * 夹具一律中性（示例插件甲 / 乙、示例引擎甲 / 乙）；断言落在账本上，不断言文案。
 */
import { describe, expect, it, vi } from 'vitest';

import { openSessionLog, SESSION_HOLDER_EVENT, sessionHolderEvent } from '@topos/core';
import {
  parseToposPluginManifest,
  SESSION_ENGINE_NEEDS_NEW_SESSION_CODE,
  SESSION_ENGINE_PERMISSION_UNAVAILABLE_CODE,
  SESSION_ENGINE_UNCLAIMED_CODE,
  type ToposPluginManifest,
} from '@topos/plugin-contract';
import {
  controlContribution,
  sessionInputContribution,
  type PluginIdentity,
  type PluginSessionInputClaim,
  type PluginSessionInputContext,
} from '@topos/plugin-node-api';
import {
  createPluginContributionRegistry,
  type PluginRuntimeCatalogEntry,
} from '@topos/plugin-runtime';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { createPluginSessionControl } from '@/plugin-session-control.js';
import type { QueuedInput, RunSubmit } from '@/types.js';

import { provisionModel, withHost } from '@test/support.js';

const ICON = 'data:image/svg+xml;base64,PHN2Zy8+';
const A: PluginIdentity = { id: '@fixture/engine-a', version: '0.0.1', generation: 1 };
const B: PluginIdentity = { id: '@fixture/engine-b', version: '0.0.1', generation: 1 };
const MODELS = { [A.id]: 'fixture-a.engines.models', [B.id]: 'fixture-b.engines.models' };
const ENGINE = { [A.id]: 'engine-a', [B.id]: 'engine-b' };

function manifestOf(plugin: PluginIdentity, levels: readonly string[]): ToposPluginManifest {
  const key = plugin.id.split('/')[1]!;
  return parseToposPluginManifest(
    JSON.stringify({
      name: plugin.id,
      version: plugin.version,
      toposPlugin: {
        protocol: '1.13',
        runtime: { entry: 'dist/plugin.js' },
        capability: {
          key,
          title: key,
          description: `${key} fixture`,
          defaultEnabled: true,
          dependencies: [],
          requires: [],
          modelSlots: [],
        },
        declares: {
          tools: [],
          prompts: [],
          controls: [MODELS[plugin.id]],
          surfaces: [],
          appActions: [],
          events: [],
          interceptors: [],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
          lifecycles: [],
          brandIcons: [{ id: 'seed', src: ICON }],
          sessionEngines: [
            {
              id: ENGINE[plugin.id],
              title: `示例引擎 ${key}`,
              brandIcon: 'seed',
              models: MODELS[plugin.id],
              permissionLevels: levels,
            },
          ],
        },
      },
    }),
  );
}

function catalogOf(
  manifests: readonly ToposPluginManifest[],
): readonly PluginRuntimeCatalogEntry[] {
  return manifests.map((manifest) => ({
    manifest,
    source: 'bundled',
    nativeCapabilities: [],
    packageRoot: `/fixture/${manifest.id}`,
    digest: `fixture:${manifest.id}`,
    state: 'active',
  }));
}

const CATALOG = catalogOf([
  manifestOf(A, ['ask-outside', 'native-auto', 'full']),
  manifestOf(B, ['read-only', 'ask-outside']),
]);

type Claim = (
  context: PluginSessionInputContext,
) => PluginSessionInputClaim | Promise<PluginSessionInputClaim>;

function fixture() {
  const registry = createPluginContributionRegistry();
  const seen = new Map<string, PluginSessionInputContext[]>();
  const listed = new Map<string, unknown>();
  const listParams: unknown[] = [];
  const install = (plugin: PluginIdentity, claim: Claim) => {
    registry.register(
      plugin,
      'session-input',
      'main',
      sessionInputContribution({
        async claim(context) {
          seen.set(plugin.id, [...(seen.get(plugin.id) ?? []), context]);
          return claim(context);
        },
      }),
    );
    const method = MODELS[plugin.id]!;
    registry.register(
      plugin,
      'control',
      method,
      controlContribution([method], async (_context, _method, params) => {
        listParams.push(params);
        const value = listed.get(plugin.id);
        if (value instanceof Error) {
          throw value;
        }
        return value ?? [];
      }),
    );
  };
  return { registry, seen, listed, listParams, install };
}

function recordingDriver() {
  const calls: RunSubmit[] = [];
  return { calls, driver: async (_host: ToposHost, submit: RunSubmit) => void calls.push(submit) };
}

async function prepared(host: ToposHost, sessionId = 's1'): Promise<void> {
  if (host.sessions.get(sessionId) !== undefined) {
    return;
  }
  if ((await host.listWorkspaces()).every((one) => one.id !== 'w1')) {
    await host.createWorkspace('w1', 'w1');
    host.selectWorkspace('w1');
    await provisionModel(host);
  }
  await host.createSession(sessionId, 'w1');
}

async function rpc(host: ToposHost, method: string, params: Record<string, unknown>) {
  const response = await dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
  if ('error' in response) {
    throw Object.assign(new Error(response.error.message), response.error.data);
  }
  return response.result as Record<string, unknown>;
}

function engineSubmit(
  sessionId: string,
  owner: PluginIdentity,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    sessionId,
    text: '交给引擎',
    modelSelection: { kind: 'engine', owner: owner.id, engineId: ENGINE[owner.id], ref: 'row-1' },
    permission: 'ask-outside',
    ...extra,
  };
}

async function logOf(host: ToposHost, sessionId: string) {
  return openSessionLog({ store: (await host.workspaceOf('w1')).events, sessionId });
}

async function holdersIn(host: ToposHost, sessionId: string): Promise<readonly unknown[]> {
  return (await (await logOf(host, sessionId)).records())
    .map(({ value }) => value)
    .filter((value) => value.type === 'extension' && value.extType === SESSION_HOLDER_EVENT)
    .map((value) => (value.type === 'extension' ? value.payload.pluginId : undefined));
}

/** 模拟主模型已在这条会话里答过一句：日志里有一条用户消息。 */
async function spokenIn(host: ToposHost, sessionId: string): Promise<void> {
  const log = await logOf(host, sessionId);
  await log.append([{ type: 'user.message', text: '先前的对话', at: Date.now() }]);
}

const claimed = (): Claim => () => ({
  kind: 'claimed',
  start: () => undefined,
  holdSession: true,
});
const grabsAll: Claim = () => ({ kind: 'claimed', start: () => undefined });
/** 按轮认领：只接这一句，不持有会话。 */
const perTurn: Claim = (context) =>
  context.input.engine === undefined
    ? { kind: 'unclaimed' }
    : { kind: 'claimed', start: () => undefined };
const SESSION = { sessionId: 's1', workspaceId: 'w1' };

function plainSubmit(sessionId: string, text: string): Record<string, unknown> {
  return { sessionId, text, sandboxMode: 'read-only' };
}
const unclaimed: Claim = () => ({ kind: 'unclaimed' });

describe('session.engines.list', () => {
  it('甲乙各贡献一行：拥有者与引擎标识由宿主补，插件自报的被丢弃；档位收窄到声明上限', async () => {
    const f = fixture();
    f.install(A, unclaimed);
    f.install(B, unclaimed);
    f.listed.set(A.id, [
      {
        ref: 'a-1',
        displayName: '示例模型甲',
        sourceId: 'source-a',
        sourceTitle: '示例来源甲',
        ready: true,
        owner: '@fixture/forged',
        engineId: 'forged',
        permissionLevels: ['read-only', 'native-auto', 'full'],
      },
    ]);
    f.listed.set(B.id, {
      models: [
        {
          ref: 'b-1',
          displayName: '示例模型乙',
          sourceId: 'source-b',
          sourceTitle: '示例来源乙',
          ready: false,
        },
      ],
    });
    await withHost(
      async (host) => {
        await prepared(host);
        const result = await rpc(host, 'session.engines.list', { workspaceId: 'w1' });
        expect(result.failures).toEqual([]);
        const rows = result.models as readonly Record<string, unknown>[];
        expect(rows).toHaveLength(2);
        expect(rows[0]).toMatchObject({
          owner: A.id,
          engineId: 'engine-a',
          brandIcon: 'seed',
          ref: 'a-1',
          ready: true,
          // 「只读」不在甲的声明上限里，插件报了也被收掉。
          permissionLevels: ['native-auto', 'full'],
        });
        expect(rows[1]).toMatchObject({
          owner: B.id,
          engineId: 'engine-b',
          ref: 'b-1',
          ready: false,
          // 行上没报档位即取声明上限。
          permissionLevels: ['read-only', 'ask-outside'],
        });
        expect(f.listParams).toContainEqual({ workspaceId: 'w1', engineId: 'engine-a' });
      },
      { pluginContributions: f.registry, pluginCatalog: CATALOG },
    );
  });

  it('行上的新任务默认档：在收窄后的档位之内才转交，否则不带；不是档位词按不合规拒收', async () => {
    const f = fixture();
    f.install(A, unclaimed);
    f.install(B, unclaimed);
    const row = { displayName: '示例模型', sourceId: 's', sourceTitle: '来源', ready: true };
    f.listed.set(A.id, [
      { ...row, ref: 'a-1', defaultPermission: 'native-auto' },
      // 「只读」不在甲的声明上限里：默认档也跟着不成立。
      { ...row, ref: 'a-2', defaultPermission: 'read-only' },
    ]);
    f.listed.set(B.id, [{ ...row, ref: 'b-1', defaultPermission: 'unknown-level' }]);
    await withHost(
      async (host) => {
        await prepared(host);
        const result = await rpc(host, 'session.engines.list', { workspaceId: 'w1' });
        const rows = result.models as readonly Record<string, unknown>[];
        expect([
          rows.map((one) => [one.ref, one.defaultPermission]),
          (result.failures as readonly { owner: string }[]).map((one) => one.owner),
        ]).toEqual([
          [
            ['a-1', 'native-auto'],
            ['a-2', undefined],
          ],
          [B.id],
        ]);
      },
      { pluginContributions: f.registry, pluginCatalog: CATALOG },
    );
  });

  it('一家列表抛错或回了不合规的行：只缺它自己并带回稳定错误码，另一家照常', async () => {
    for (const broken of [new Error('目录读取失败'), [{ ref: '', displayName: 'x' }]]) {
      const f = fixture();
      f.install(A, unclaimed);
      f.install(B, unclaimed);
      f.listed.set(A.id, [
        { ref: 'a-1', displayName: '示例模型甲', sourceId: 's', sourceTitle: '来源', ready: true },
      ]);
      f.listed.set(B.id, broken);
      await withHost(
        async (host) => {
          await prepared(host);
          const result = await rpc(host, 'session.engines.list', { workspaceId: 'w1' });
          expect((result.models as readonly { owner: string }[]).map((row) => row.owner)).toEqual([
            A.id,
          ]);
          expect(result.failures).toEqual([
            { owner: B.id, engineId: 'engine-b', code: expect.any(String) },
          ]);
        },
        { pluginContributions: f.registry, pluginCatalog: CATALOG },
      );
    }
  });

  it('行上报的思考档名原样带出；档名重复或不是短串的那一家整家判不合规', async () => {
    const row = { ref: 'a-1', displayName: '示例模型甲', sourceId: 's', sourceTitle: '来源' };
    const f = fixture();
    f.install(A, unclaimed);
    f.install(B, unclaimed);
    f.listed.set(A.id, [
      { ...row, ready: true, capabilities: { thinking: true, thinkingLevels: ['low', 'xhigh'] } },
    ]);
    f.listed.set(B.id, [{ ...row, ready: true, capabilities: { thinkingLevels: ['low', 'low'] } }]);
    await withHost(
      async (host) => {
        await prepared(host);
        const result = await rpc(host, 'session.engines.list', { workspaceId: 'w1' });
        const rows = result.models as readonly Record<string, unknown>[];
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          owner: A.id,
          capabilities: { thinking: true, thinkingLevels: ['low', 'xhigh'] },
        });
        expect(result.failures).toEqual([
          { owner: B.id, engineId: 'engine-b', code: expect.any(String) },
        ]);
      },
      { pluginContributions: f.registry, pluginCatalog: CATALOG },
    );
  });

  it('没有任何插件声明引擎：列表为空，不调用任何 control', async () => {
    const f = fixture();
    await withHost(
      async (host) => {
        await prepared(host);
        expect(await rpc(host, 'session.engines.list', { workspaceId: 'w1' })).toEqual({
          models: [],
          failures: [],
        });
        expect(f.listParams).toEqual([]);
      },
      { pluginContributions: f.registry },
    );
  });
});

describe('session.submit 带引擎选择', () => {
  it('只问拥有者并把选择交给它；主模型不调用；归属事实恰好一条且是拥有者', async () => {
    const f = fixture();
    // 乙谁都认领：若宿主也问了乙，就会报重复认领。
    f.install(A, claimed());
    f.install(B, grabsAll);
    const model = recordingDriver();
    await withHost(
      async (host) => {
        await prepared(host);
        await rpc(host, 'session.submit', engineSubmit('s1', A));
        expect(f.seen.get(A.id)?.[0]?.input.engine).toEqual({
          engineId: 'engine-a',
          ref: 'row-1',
          permission: 'ask-outside',
        });
        expect(f.seen.has(B.id)).toBe(false);
        expect(model.calls).toEqual([]);
        expect(await holdersIn(host, 's1')).toEqual([A.id]);
      },
      { driver: model.driver, pluginContributions: f.registry, pluginCatalog: CATALOG },
    );
  });

  it('选择里带思考档位：原样交给拥有者，宿主不解释档名', async () => {
    const f = fixture();
    f.install(A, claimed());
    await withHost(
      async (host) => {
        await prepared(host);
        const submit = engineSubmit('s1', A);
        await rpc(host, 'session.submit', {
          ...submit,
          modelSelection: { ...(submit.modelSelection as object), thinking: 'xhigh' },
        });
        expect(f.seen.get(A.id)?.[0]?.input.engine).toEqual({
          engineId: 'engine-a',
          ref: 'row-1',
          permission: 'ask-outside',
          thinking: 'xhigh',
        });
      },
      { pluginContributions: f.registry, pluginCatalog: CATALOG },
    );
  });

  it('拥有者在认领中自己写了归属事实：宿主不再重复写', async () => {
    const f = fixture();
    let current: ToposHost | undefined;
    f.install(A, async ({ session }) => {
      const log = openSessionLog({
        store: (await current!.workspaceOf(session.workspaceId)).events,
        sessionId: session.sessionId,
      });
      await log.append([sessionHolderEvent(A.id, Date.now())]);
      return { kind: 'claimed', start: () => undefined, holdSession: true };
    });
    await withHost(
      async (host) => {
        current = host;
        await prepared(host);
        await rpc(host, 'session.submit', engineSubmit('s1', A));
        expect(await holdersIn(host, 's1')).toEqual([A.id]);
      },
      { pluginContributions: f.registry, pluginCatalog: CATALOG },
    );
  });

  it('拥有者没认领：SESSION_ENGINE_UNCLAIMED，主模型 0 次、不写归属、别家不被问', async () => {
    const f = fixture();
    f.install(A, unclaimed);
    f.install(B, grabsAll);
    const model = recordingDriver();
    await withHost(
      async (host) => {
        await prepared(host);
        await expect(rpc(host, 'session.submit', engineSubmit('s1', A))).rejects.toMatchObject({
          code: SESSION_ENGINE_UNCLAIMED_CODE,
          pluginId: A.id,
        });
        expect(f.seen.get(A.id)).toHaveLength(1);
        expect(f.seen.has(B.id)).toBe(false);
        expect(model.calls).toEqual([]);
        expect(await holdersIn(host, 's1')).toEqual([]);
        expect(host.sessions.require('s1').phase).toBe('idle');
      },
      { driver: model.driver, pluginContributions: f.registry, pluginCatalog: CATALOG },
    );
  });

  it('拥有者不在场或没声明这个引擎：同样拒收，主模型 0 次', async () => {
    const f = fixture();
    // 甲在目录里声明了引擎，但没有注册认领贡献；乙谁都认领。
    f.install(B, grabsAll);
    const model = recordingDriver();
    await withHost(
      async (host) => {
        await prepared(host);
        await expect(rpc(host, 'session.submit', engineSubmit('s1', A))).rejects.toMatchObject({
          code: SESSION_ENGINE_UNCLAIMED_CODE,
        });
        await expect(
          rpc(
            host,
            'session.submit',
            engineSubmit('s1', B, {
              modelSelection: { kind: 'engine', owner: B.id, engineId: 'engine-a', ref: 'r' },
            }),
          ),
        ).rejects.toMatchObject({ code: SESSION_ENGINE_UNCLAIMED_CODE });
        expect(f.seen.has(B.id)).toBe(false);
        expect(model.calls).toEqual([]);
      },
      { driver: model.driver, pluginContributions: f.registry, pluginCatalog: CATALOG },
    );
  });

  it('档位不在声明上限内、缺档位、与主模型参数并用：一律拒收，不降级不缺省为最宽', async () => {
    const f = fixture();
    f.install(B, claimed());
    const model = recordingDriver();
    await withHost(
      async (host) => {
        await prepared(host);
        await expect(
          rpc(host, 'session.submit', engineSubmit('s1', B, { permission: 'full' })),
        ).rejects.toMatchObject({ code: SESSION_ENGINE_PERMISSION_UNAVAILABLE_CODE });
        await expect(
          rpc(host, 'session.submit', engineSubmit('s1', B, { permission: undefined })),
        ).rejects.toMatchObject({
          code: 'INVALID_PARAMS',
        });
        await expect(
          rpc(host, 'session.submit', engineSubmit('s1', B, { modelProfileId: 'p' })),
        ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
        expect(f.seen.has(B.id)).toBe(false);
        expect(model.calls).toEqual([]);
      },
      { driver: model.driver, pluginContributions: f.registry, pluginCatalog: CATALOG },
    );
  });

  it('已有主模型对话、无归属的会话：引擎按轮认领，不写归属；收场后下一句不点引擎交主模型', async () => {
    const f = fixture();
    f.install(A, perTurn);
    const model = recordingDriver();
    await withHost(
      async (host) => {
        await prepared(host);
        await spokenIn(host, 's1');
        await rpc(host, 'session.submit', engineSubmit('s1', A));
        expect(f.seen.get(A.id)).toHaveLength(1);
        expect(await holdersIn(host, 's1')).toEqual([]);
        expect(model.calls).toEqual([]);

        const control = createPluginSessionControl(host, A);
        control.setPhase(SESSION, 'idle');
        await control.settled(SESSION);
        await rpc(host, 'session.submit', plainSubmit('s1', '换回主模型'));
        expect(model.calls.map((call) => call.text)).toEqual(['换回主模型']);
        expect(await holdersIn(host, 's1')).toEqual([]);
      },
      { driver: model.driver, pluginContributions: f.registry, pluginCatalog: CATALOG },
    );
  });

  it('引擎这一轮还没收场时来一句不点引擎的：进平台队列，收场后才交主模型', async () => {
    const f = fixture();
    f.install(A, perTurn);
    const model = recordingDriver();
    await withHost(
      async (host) => {
        await prepared(host);
        await rpc(host, 'session.submit', engineSubmit('s1', A));
        await rpc(host, 'session.submit', plainSubmit('s1', '排在引擎后面'));
        expect(model.calls).toEqual([]);
        expect(host.sessions.queueOf('s1').map((item) => item.text)).toEqual(['排在引擎后面']);

        const control = createPluginSessionControl(host, A);
        control.setPhase(SESSION, 'idle');
        await control.settled(SESSION);
        await vi.waitFor(() => {
          expect(model.calls.map((call) => call.text)).toEqual(['排在引擎后面']);
        });
        expect(await holdersIn(host, 's1')).toEqual([]);
      },
      { driver: model.driver, pluginContributions: f.registry, pluginCatalog: CATALOG },
    );
  });

  it('已归甲的会话选乙的引擎：要求新建会话，不转让归属', async () => {
    const f = fixture();
    f.install(A, claimed());
    f.install(B, claimed());
    await withHost(
      async (host) => {
        await prepared(host);
        await rpc(host, 'session.submit', engineSubmit('s1', A));
        await expect(rpc(host, 'session.submit', engineSubmit('s1', B))).rejects.toMatchObject({
          code: SESSION_ENGINE_NEEDS_NEW_SESSION_CODE,
        });
        expect(f.seen.has(B.id)).toBe(false);
        expect(await holdersIn(host, 's1')).toEqual([A.id]);
      },
      { pluginContributions: f.registry, pluginCatalog: CATALOG },
    );
  });

  it('已归拥有者的会话再发一句：不再判空会话，照常交给拥有者', async () => {
    const f = fixture();
    f.install(A, claimed());
    await withHost(
      async (host) => {
        await prepared(host);
        await rpc(host, 'session.submit', engineSubmit('s1', A));
        await spokenIn(host, 's1');
        await rpc(host, 'session.submit', engineSubmit('s1', A, { permission: 'full' }));
        expect(f.seen.get(A.id)?.map((one) => one.input.engine?.permission)).toEqual([
          'ask-outside',
          'full',
        ]);
        expect(await holdersIn(host, 's1')).toEqual([A.id]);
      },
      { pluginContributions: f.registry, pluginCatalog: CATALOG },
    );
  });

  it('交平台排队的一句：放行时仍只问拥有者并带着选择；拥有者放行时不认领同样拒收', async () => {
    for (const release of ['claim', 'decline'] as const) {
      const f = fixture();
      const start = vi.fn();
      f.install(A, (context) => {
        if (!context.fromQueue) {
          return { kind: 'queued', state: { step: 1 } };
        }
        return release === 'claim' ? { kind: 'claimed', start } : { kind: 'unclaimed' };
      });
      f.install(B, grabsAll);
      const model = recordingDriver();
      await withHost(
        async (host) => {
          await prepared(host);
          await rpc(host, 'session.submit', engineSubmit('s1', A));
          const queued = [...host.sessions.queueOf('s1')];
          host.sessions.clearQueue('s1');
          const resumed = host.resumeQueued('s1', queued[0] as QueuedInput);
          if (release === 'claim') {
            await resumed;
            expect(start).toHaveBeenCalledTimes(1);
          } else {
            await expect(resumed).rejects.toMatchObject({ code: SESSION_ENGINE_UNCLAIMED_CODE });
          }
          expect(f.seen.get(A.id)?.[1]?.input.engine).toMatchObject({ ref: 'row-1' });
          expect(f.seen.has(B.id)).toBe(false);
          expect(model.calls).toEqual([]);
        },
        { driver: model.driver, pluginContributions: f.registry, pluginCatalog: CATALOG },
      );
    }
  });

  it('不带引擎选择：没人认领仍交主模型（既有行为不变）', async () => {
    const f = fixture();
    f.install(A, unclaimed);
    const model = recordingDriver();
    await withHost(
      async (host) => {
        await prepared(host);
        await rpc(host, 'session.submit', {
          sessionId: 's1',
          text: '普通输入',
          sandboxMode: 'read-only',
        });
        expect(model.calls.map((call) => call.text)).toEqual(['普通输入']);
        expect(f.seen.get(A.id)?.[0]?.input).not.toHaveProperty('engine');
      },
      { driver: model.driver, pluginContributions: f.registry, pluginCatalog: CATALOG },
    );
  });
});
