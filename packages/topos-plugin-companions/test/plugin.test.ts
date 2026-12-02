import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { PluginControlContribution } from '@topos/plugin-node-api';
import plugin from '@/plugin.js';
import { createCompanionControl } from '@/control.js';
import { companionSummonProvider } from '@/summon-provider.js';
import { companionRunGuard } from '@/run-guard.js';
import type { Companion } from '@/types.js';
import { fixture } from '@/../test/fixture.js';

vi.mock('@topos/plugin-memory', () => ({
  MEMORY_INSTANCE_CONFIG_KEY: 'topos.memory.instance',
  memoryConfigOf: (config: { extensions?: Record<string, unknown> }) =>
    config.extensions?.['topos.memory'],
}));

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

  it('共享记忆存在时，运行守卫拒绝原生输入旁路且不改别的配置', async () => {
    const f = await create();
    const run = {
      session: {
        workspace: { process: { docs: f.docs }, userId: 'local', workspaceId: 'w1' },
        log: { sessionId: f.one.canonicalSessionId },
      },
    };
    const config = { extensions: { 'topos.memory': { inject: true } } };
    await expect(companionRunGuard.attach!({ run, config } as never)).rejects.toMatchObject({
      code: 'RESOURCE_ISOLATION_UNAVAILABLE',
    });
    expect(config.extensions['topos.memory']).toEqual({ inject: true });
  });

  it('共享记忆缺席时允许独立对话，普通会话不受额外限制', async () => {
    const f = await create();
    const run = {
      session: {
        workspace: { process: { docs: f.docs }, userId: 'local', workspaceId: 'w1' },
        log: { sessionId: f.one.canonicalSessionId },
      },
    };
    expect((await companionRunGuard.attach!({ run, config: {} } as never)).config).toEqual({});
    run.session.log.sessionId = 'ordinary';
    expect(
      (
        await companionRunGuard.attach!({
          run,
          config: { extensions: { 'topos.memory': {} } },
        } as never)
      ).config.extensions,
    ).toEqual({ 'topos.memory': {} });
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
