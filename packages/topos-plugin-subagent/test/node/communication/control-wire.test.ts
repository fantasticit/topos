import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  activateKernelPluginDefinition,
  createKernelPluginRegistry,
  createKernelPluginScopeManager,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
  type PluginControlContext,
} from '@topos/core';
import { WORK_BUILTIN_PLUGIN } from '@topos/plugin-work';
import { describe, expect, it } from 'vitest';
import { SUBAGENT_BUILTIN_PLUGIN } from '@/builtin-plugin';
import { childSessionIdOf } from '@/child';
import {
  SUBAGENT_COMMUNICATION_SERVICE,
  type CollaborationBroker,
} from '@/node/communication/collaboration-broker';
import {
  sendAgentCollaborationMessage,
  type CollaborationMessage,
  type CollaborationParticipantView,
} from '@/node/communication/collaboration';

async function fixture() {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-communication-wire-'));
  const process = createProcessContext({ home });
  const workspace = await openWorkspaceContext(process, {
    userId: 'local',
    workspaceId: 'w1',
    createIfMissing: true,
  });
  const parent = openSessionContext(workspace, { sessionId: 'parent' });
  const child = openSessionContext(workspace, { sessionId: childSessionIdOf('parent', 'worker') });
  await parent.log.append([{ type: 'user.message', text: '主任务' }]);
  await child.log.append([{ type: 'user.message', text: '子任务' }]);
  const registry = createKernelPluginRegistry();
  await activateKernelPluginDefinition(registry, WORK_BUILTIN_PLUGIN, { provenance: 'builtin' });
  await activateKernelPluginDefinition(registry, SUBAGENT_BUILTIN_PLUGIN, {
    provenance: 'builtin',
  });
  const scopes = createKernelPluginScopeManager(registry);
  const scope = await scopes.open(parent);
  const broker = await scope.resolve<CollaborationBroker>(SUBAGENT_COMMUNICATION_SERVICE);
  let catalogs: readonly { owner: string; items: unknown }[] = [];
  const context: PluginControlContext = {
    process,
    adapters: {
      host: {
        assets: async () => ({ packages: [] }),
        userId: 'local',
        selectedWorkspaceId: 'w1',
        openWorkspace: async () => workspace,
        openSession: async () => ({ context: parent, services: scope }),
        catalog: async () => catalogs,
      },
    },
  };
  async function control(name: string, params = {}, input = context): Promise<unknown> {
    const found = registry.controlMethods.find(
      (one) => one.contribution.name === name && one.pluginId === '@topos/plugin-subagent',
    );
    if (found === undefined) {
      throw new Error(`缺少通信控制贡献：${name}`);
    }
    return found.contribution.run(input, {
      workspaceId: 'w1',
      sessionId: parent.sessionId,
      ...params,
    });
  }
  return {
    process,
    workspace,
    parent,
    child,
    broker,
    context,
    control,
    catalogs: (value: typeof catalogs) => {
      catalogs = value;
    },
    async dispose() {
      await scopes.dispose();
      registry.dispose();
      child.dispose();
      parent.dispose();
      workspace.dispose();
      process.dispose();
      await rm(home, { recursive: true, force: true });
    },
  };
}

describe('通信由子代理注册的控制与会话服务真实闭环', () => {
  it('用户投递、边界消费、Agent回复都写入同一审计历史', async () => {
    const f = await fixture();
    try {
      f.broker.open(f.child.sessionId);
      f.broker.open(f.parent.sessionId);
      expect(await f.control('collaboration-list')).toMatchObject([
        { participant: { kind: 'subagent', id: 'worker' }, status: 'active' },
      ]);
      const params = {
        targetSessionId: f.child.sessionId,
        body: ' 补充来源 ',
        intent: 'context',
        messageId: 'user-message',
      };
      const sent = (await f.control('collaboration-send', params)) as CollaborationMessage;
      expect(sent).toMatchObject({ body: '补充来源', status: 'queued' });
      expect(await f.control('collaboration-send', params)).toMatchObject({ id: sent.id });
      await f.child.log.append(f.broker.claim(f.child.sessionId));
      expect(await f.control('collaboration-history')).toMatchObject([
        { id: sent.id, status: 'consumed' },
      ]);
      await f.control('collaboration-send', params);
      expect(f.broker.claim(f.child.sessionId)).toEqual([]);
      await sendAgentCollaborationMessage({
        workspace: f.workspace,
        sessionId: f.parent.sessionId,
        senderSessionId: f.child.sessionId,
        targetSessionId: f.parent.sessionId,
        body: '已处理',
        id: 'reply',
        now: Date.now(),
        runId: 'run',
        replyTo: sent.id,
        broker: f.broker,
      });
      const history = (await f.control('collaboration-history')) as CollaborationMessage[];
      expect(history.find((one) => one.id === sent.id)?.status).toBe('replied');
      expect(f.broker.claim(f.parent.sessionId)).toHaveLength(1);
      await expect(
        sendAgentCollaborationMessage({
          workspace: f.workspace,
          sessionId: f.parent.sessionId,
          senderSessionId: f.parent.sessionId,
          targetSessionId: f.child.sessionId,
          body: '错误关联',
          id: 'bad-reply',
          now: Date.now(),
          runId: 'run',
          replyTo: sent.id,
          broker: f.broker,
        }),
      ).rejects.toMatchObject({ code: 'COLLABORATION_INVALID_REPLY' });
      await expect(
        f.control('collaboration-send', { ...params, body: '同标识不同内容' }),
      ).rejects.toMatchObject({ code: 'COLLABORATION_CONFLICT' });
    } finally {
      await f.dispose();
    }
  });
  it('恢复时已记录的收件箱与重复消息不匹配必须拒绝，不追加第二份内容', async () => {
    const f = await fixture();
    try {
      f.broker.open(f.child.sessionId);
      await f.child.log.append([
        {
          type: 'extension',
          extType: 'topos.collaboration.inbox',
          payload: { id: 'durable', body: '另一条内容', createdAt: 1 },
        },
      ]);
      await expect(
        f.control('collaboration-send', {
          targetSessionId: f.child.sessionId,
          body: '请求阶段报告',
          intent: 'progress',
          messageId: 'durable',
        }),
      ).rejects.toMatchObject({ code: 'COLLABORATION_CONFLICT' });
      expect(
        (await f.child.log.records()).filter((one) => one.value.type === 'extension'),
      ).toHaveLength(1);
    } finally {
      await f.dispose();
    }
  });
  it('无接收边界不会虚报可投递，失败留下取消回执，错误回复与跨会话拒绝', async () => {
    const f = await fixture();
    try {
      expect(await f.control('collaboration-list')).toMatchObject([{ status: 'ended' }]);
      await expect(
        f.control('collaboration-send', {
          targetSessionId: f.child.sessionId,
          body: '消息',
          intent: 'adjust',
          messageId: 'failed',
        }),
      ).rejects.toMatchObject({ code: 'COLLABORATION_REJECTED' });
      expect(await f.control('collaboration-history')).toMatchObject([
        { id: 'failed', status: 'failed' },
      ]);
      const agent = {
        workspace: f.workspace,
        sessionId: f.parent.sessionId,
        senderSessionId: f.child.sessionId,
        targetSessionId: f.parent.sessionId,
        body: '响应',
        id: 'reply',
        now: 1,
        runId: 'r1',
        broker: f.broker,
      };
      await expect(
        sendAgentCollaborationMessage({ ...agent, targetSessionId: f.child.sessionId }),
      ).rejects.toThrow();
      await expect(
        sendAgentCollaborationMessage({ ...agent, targetSessionId: 'outside' }),
      ).rejects.toThrow();
      await expect(
        sendAgentCollaborationMessage({ ...agent, replyTo: 'missing' }),
      ).rejects.toMatchObject({ code: 'COLLABORATION_INVALID_REPLY' });
      await expect(sendAgentCollaborationMessage(agent)).rejects.toMatchObject({
        code: 'COLLABORATION_REJECTED',
      });
      await expect(
        f.control('collaboration-send', {
          targetSessionId: 'outside',
          body: '消息',
          intent: 'adjust',
          messageId: 'outside',
        }),
      ).rejects.toMatchObject({ code: 'COLLABORATION_REJECTED' });
      await expect(
        f.control('collaboration-send', {
          targetSessionId: f.child.sessionId,
          body: '消息',
          intent: 'invalid',
          messageId: 'bad',
        }),
      ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
      await expect(
        f.control(
          'collaboration-list',
          {},
          {
            process: f.process,
            adapters: {
              host: {
                userId: 'local',
                assets: async () => ({ packages: [] }),
                openWorkspace: async () => f.workspace,
              },
            },
          },
        ),
      ).rejects.toMatchObject({ code: 'PLUGIN_ADAPTER_MISSING' });
    } finally {
      await f.dispose();
    }
  });
  it('参与者目录富化与来源冲突显式裁决，撤销来源立即生效', async () => {
    const f = await fixture();
    try {
      f.broker.open(f.child.sessionId);
      const row = { participant: { sessionId: f.child.sessionId, expert: 'writer' } };
      f.catalogs([{ owner: 'fixture', items: [row, { participant: { sessionId: 'unknown' } }] }]);
      expect(await f.control('collaboration-list')).toMatchObject([
        { participant: { expert: 'writer' } },
      ]);
      f.catalogs([
        { owner: 'first', items: [row] },
        { owner: 'second', items: [row] },
      ]);
      await expect(f.control('collaboration-list')).rejects.toMatchObject({
        code: 'PARTICIPANT_CATALOG_CONFLICT',
      });
      for (const items of [null, [null], [{}], [{ participant: {} }]]) {
        f.catalogs([{ owner: 'bad', items }]);
        await expect(f.control('collaboration-list')).rejects.toMatchObject({
          code: 'INVALID_PARTICIPANT_CATALOG',
        });
      }
      f.catalogs([]);
      const duplicate: CollaborationParticipantView = {
        participant: { kind: 'subagent', id: 'worker', sessionId: f.child.sessionId },
        status: 'active',
      };
      const remove = f.broker.registerParticipants('fixture', async () => [duplicate]);
      expect(() => f.broker.registerParticipants('fixture', async () => [])).toThrow();
      await expect(f.control('collaboration-list')).rejects.toMatchObject({
        code: 'COLLABORATION_CONFLICT',
      });
      remove();
      remove();
      expect(await f.control('collaboration-list')).toHaveLength(1);
    } finally {
      await f.dispose();
    }
  });
});
