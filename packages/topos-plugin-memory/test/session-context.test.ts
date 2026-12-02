/**
 * 执行方的一轮也带上记忆：会话上下文贡献按会话取仓储（实例绑定由本插件自己判），复用主循环同一
 * 召回；嵌入模型不可用或失败时按词法召回；什么都没召回到即不带。经正式插件入口登记。
 */
import { afterEach, describe, expect, it } from 'vitest';
import { makeAgentFixture, type AgentFixture } from '@topos/core/testing';
import type {
  PluginAuxiliaryModelAccess,
  PluginControlContext,
  PluginRegistrar,
  PluginSessionContextContribution,
} from '@topos/plugin-node-api';

import plugin from '@/plugin.js';
import { instanceMemoryControl } from '@/instance-memory.js';
import { createMemoryRepository } from '@/repository.js';
import { userMemoryDirOf, workspaceMemoryDirOf } from '@/paths.js';

let fixture: AgentFixture | undefined;
afterEach(async () => fixture?.cleanup());

async function contribution(): Promise<PluginSessionContextContribution> {
  let found: PluginSessionContextContribution | undefined;
  await plugin.activate({
    register: (kind, _id, value) => {
      if (kind === 'session-context') {
        found = value as PluginSessionContextContribution;
      }
      return { revoke() {} };
    },
  } as PluginRegistrar);
  if (found === undefined) {
    throw new Error('插件入口没有登记会话上下文贡献');
  }
  return found;
}

async function setup() {
  fixture = await makeAgentFixture({ attempts: [] });
  const f = fixture;
  const owner = '@topos/example';
  const scope = { kind: 'instance', owner, instanceId: 'a' };
  const context: PluginControlContext = {
    home: f.runtime.home,
    runtime: f.runtime,
    userId: f.workspace.userId,
    workspaceId: f.workspace.workspaceId,
    peerCaller: { id: owner, generation: 1, version: '0.0.1' },
    workspace: { contextOf: async () => f.workspace } as never,
  };
  const call = (method: string, params: Record<string, unknown>) =>
    instanceMemoryControl.handle(context, method, {
      workspaceId: f.workspace.workspaceId,
      scope,
      ...params,
    });
  const ordinary = createMemoryRepository({
    docs: f.runtime.docs,
    userMemoryDir: userMemoryDirOf(f.runtime.layout.user(f.workspace.userId)),
    workspaceMemoryDir: workspaceMemoryDirOf(f.workspace.scope.paths),
    workspaceId: f.workspace.workspaceId,
  });
  await ordinary.create({ scope: 'workspace', text: '部署窗口固定在周四晚上' });
  await call('memory.instances.create', { text: '实例约定：部署前先通知值班' });
  await call('memory.instances.bind', { sessionId: 'bound-session' });
  const ask = async (sessionId: string, text: string, models?: PluginAuxiliaryModelAccess) =>
    (await contribution()).contribute({
      workspace: f.workspace,
      sessionId,
      text,
      signal: new AbortController().signal,
      ...(models === undefined ? {} : { auxiliaryModels: models }),
    });
  return { ask };
}

describe('记忆的会话上下文贡献', () => {
  it('普通会话：按标准落点召回，交回来源标签与召回正文', async () => {
    const { ask } = await setup();
    const fragment = await ask('ordinary-session', '部署窗口是哪天');
    expect(fragment?.label).toEqual(expect.any(String));
    expect(fragment?.text).toContain('部署窗口固定在周四晚上');
    expect(fragment?.text).not.toContain('实例约定');
  });

  it('绑定了实例的会话：只召回该实例的记忆，不串普通任务的记忆', async () => {
    const { ask } = await setup();
    const fragment = await ask('bound-session', '部署前要做什么');
    expect(fragment?.text).toContain('实例约定：部署前先通知值班');
    expect(fragment?.text).not.toContain('周四晚上');
  });

  it('嵌入模型调用失败：退回词法召回，照样带上', async () => {
    const { ask } = await setup();
    const slots: string[] = [];
    let embedded = 0;
    const failing = {
      bind: () => undefined,
      completePrompt: () => undefined,
      embedding: (key: string) => {
        slots.push(key);
        return {
          id: 'fixture-embedding',
          embed: async () => {
            embedded += 1;
            throw new Error('embedding unavailable');
          },
        };
      },
    } as unknown as PluginAuxiliaryModelAccess;
    const fragment = await ask('ordinary-session', '部署窗口是哪天', failing);
    expect(slots).toEqual(['topos.memory:embedding']);
    expect(embedded).toBeGreaterThan(0);
    expect(fragment?.text).toContain('部署窗口固定在周四晚上');
  });

  it('没有相关记忆：不带', async () => {
    const { ask } = await setup();
    expect(await ask('ordinary-session', 'zzqx')).toBeUndefined();
  });
});
