import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { PluginControlContribution } from '@topos/plugin-node-api';
import plugin from '@/plugin.js';
import { createCompanionControl } from '@/control.js';
import { companionSummonProvider } from '@/summon-provider.js';
import { companionRunGuard } from '@/run-guard.js';
import type { Companion } from '@/types.js';
import { fixture } from '@/../test/fixture.js';

type GuardContext = Parameters<NonNullable<typeof companionRunGuard.attach>>[0];

/** 平台签给运行守卫的插件间调用端口；这里记下每次调用并按夹具作答。 */
function guardWith(answer: () => Promise<unknown>, withPeers = true) {
  const calls: unknown[][] = [];
  const peers = {
    call: async (...args: unknown[]) => {
      calls.push(args.slice(0, 3));
      return answer();
    },
  };
  const guard = {
    attach: (context: Partial<GuardContext>) =>
      companionRunGuard.attach!({
        ...context,
        ...(withPeers ? { peers } : {}),
      } as GuardContext),
  };
  return { guard, calls };
}

function runOf(f: Awaited<ReturnType<typeof create>>, sessionId = f.one.canonicalSessionId) {
  return {
    signal: new AbortController().signal,
    session: {
      workspace: {
        process: { docs: f.docs, home: '/fixture' },
        userId: 'local',
        workspaceId: 'w1',
      },
      log: { sessionId },
    },
  };
}

async function create() {
  const f = fixture();
  const control = createCompanionControl();
  const one = (await control.handle(f.context, 'companions.create', {
    requestId: 'new',
    name: '长期伙伴',
    definitionId: 'role',
  })) as Companion;
  return { ...f, control, one };
}

describe('发行插件的真实贡献接线', () => {
  it('激活注册控制面、后台、召唤与运行守卫，RPC可以实际调用', async () => {
    const registrations = new Map<string, unknown>();
    plugin.activate({
      register: (kind: string, id: string, value: unknown) => {
        registrations.set(`${kind}:${id}`, value);
      },
    } as never);
    const manifest = JSON.parse(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    ) as {
      toposPlugin: {
        declares: { surfaces: { id: string; entry: string; sidebarSection: unknown }[] };
      };
    };
    const declared = manifest.toposPlugin.declares.surfaces[0]!;
    const surface = registrations.get(`surface:${declared.id}`) as {
      entry: string;
      export: string;
      definition: { sidebarSection: unknown };
    };
    expect(surface.entry).toBe(declared.entry);
    expect(surface.definition.sidebarSection).toEqual(declared.sidebarSection);
    expect(surface.export).toBe('mountPluginSurface');
    const control = registrations.get('control:companions.create') as PluginControlContribution;
    const f = fixture();
    const one = (await control.handle(f.context, 'companions.create', {
      requestId: 'r',
      name: '核对',
      definitionId: 'role',
    })) as Companion;
    expect(one.canonicalSessionId).toBeDefined();
    expect(registrations.has('background-service:companions.runtime')).toBe(true);
    expect(registrations.has('run:companions.isolation')).toBe(true);
    expect(registrations.has('summon-provider:companions.snapshots')).toBe(true);
  });

  it('固定快照直接装配人格，不再读取原定义；暂停的记录不能直接运行', async () => {
    const f = await create();
    const workspace = { process: { docs: f.docs }, userId: 'local', workspaceId: 'w1' };
    const persona = await companionSummonProvider.resolve({ workspace } as never, f.one.id);
    expect(persona?.persona?.body).toBe(f.one.definition.persona.body);
    await f.control.handle(f.context, 'companions.set-status', {
      requestId: 'p',
      id: f.one.id,
      expectedRevision: 1,
      status: 'paused',
    });
    expect(await companionSummonProvider.resolve({ workspace } as never, f.one.id)).toBeUndefined();
  });

  it('记忆插件在场、会话没绑定到这位伙伴：运行守卫拒绝原生输入旁路，且不改配置', async () => {
    const f = await create();
    const { guard, calls } = guardWith(async () => ({ bound: false }));
    const config = { extensions: { 'topos.memory': { inject: true } } };
    await expect(guard.attach!({ run: runOf(f), config } as never)).rejects.toMatchObject({
      code: 'RESOURCE_ISOLATION_UNAVAILABLE',
    });
    expect(config.extensions['topos.memory']).toEqual({ inject: true });
    expect(calls).toEqual([
      [
        '@topos/plugin-memory',
        'memory.instances.bound',
        {
          workspaceId: 'w1',
          sessionId: f.one.canonicalSessionId,
          scope: { kind: 'instance', owner: '@topos/plugin-companions', instanceId: f.one.id },
        },
      ],
    ]);
  });

  it('记忆插件在场且已绑定到这位伙伴：放行，配置原样', async () => {
    const f = await create();
    const { guard } = guardWith(async () => ({ bound: true }));
    const config = { extensions: { 'topos.memory': {} } };
    expect((await guard.attach!({ run: runOf(f), config } as never)).config).toBe(config);
  });

  it('记忆插件缺席：按可选依赖降级放行；普通会话不问记忆插件', async () => {
    const f = await create();
    const { guard, calls } = guardWith(async () => {
      throw Object.assign(new Error('未安装'), { code: 'PLUGIN_PEER_UNAVAILABLE' });
    });
    expect((await guard.attach!({ run: runOf(f), config: {} } as never)).config).toEqual({});
    expect(calls).toHaveLength(1);
    await guard.attach!({ run: runOf(f, 'ordinary'), config: {} } as never);
    expect(calls).toHaveLength(1);
  });

  it('拿不到插件间调用端口或核对本身出错：拒绝，不当作核对通过', async () => {
    const f = await create();
    const without = guardWith(async () => ({ bound: true }), false).guard;
    await expect(without.attach({ run: runOf(f), config: {} } as never)).rejects.toMatchObject({
      code: 'RESOURCE_ISOLATION_UNAVAILABLE',
    });
    const { guard } = guardWith(async () => {
      throw Object.assign(new Error('目标出错'), { code: 'INSTANCE_SCOPE_CONFLICT' });
    });
    await expect(guard.attach!({ run: runOf(f), config: {} } as never)).rejects.toMatchObject({
      code: 'INSTANCE_SCOPE_CONFLICT',
    });
  });

  it('交接回执稳定并只指向指定伙伴，未知附件拒绝，不重复提交', async () => {
    const f = await create();
    const params = {
      requestId: 'voice',
      companionId: f.one.id,
      conversationId: f.one.conversationId,
      text: '核对材料',
      sourceRef: 'voice:capture',
    };
    const receipt = (await f.control.handle(f.context, 'handoff.accept', params)) as {
      handoffId: string;
      receiptId: string;
      inputId: string;
    };
    const stored = (await f.control.handle(f.context, 'conversations.get', {
      id: f.one.conversationId,
    })) as { messages: { sourceRef?: string }[] };
    expect(stored.messages[0]?.sourceRef).toBe('voice:capture');
    expect(receipt.inputId).toBeDefined();
    expect(receipt.receiptId).toBe(receipt.handoffId);
    const repeated = await f.control.handle(f.context, 'handoff.accept', params);
    expect(repeated).toEqual(receipt);
    expect(f.submit).toHaveBeenCalledTimes(1);
    await expect(
      f.control.handle(f.context, 'handoff.accept', {
        ...params,
        requestId: 'image',
        attachmentRefs: ['blob'],
      }),
    ).rejects.toMatchObject({ code: 'CAPABILITY_UNAVAILABLE' });
  });
});
