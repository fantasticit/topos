import { expect, it, vi } from 'vitest';
import { handleAssistant } from '@/assistants/rpc.js';
import { assistantPolicyFor, assistantStore } from '@topos/plugin-assistant-channels';
import { handleConnector } from '@/connectors/rpc.js';
import { connectorManagerFor, startConnectorServices } from '@/connectors/wiring.js';
import type { ToposHost } from '@/host.js';
import { openWorkspace, provisionModel, withHost } from '@/../test/support.js';

const policyFor = (host: ToposHost, sessionId: string) =>
  assistantPolicyFor(
    {
      docs: host.process.docs,
      userId: host.userId,
      workspaceIdOf: (id) => host.sessions.get(id)?.workspaceId,
    },
    sessionId,
  );

it('助理控制面复用持久对话，停用后本地运行策略拒绝继续', async () => {
  await withHost(async (host) => {
    await provisionModel(host);
    await openWorkspace(host);
    await handleAssistant(host, 'assistant.save', {
      id: 'assistant',
      name: '助理',
      workspaceId: 'w1',
      enabled: true,
      sandboxMode: 'read-only',
    });
    const profile = (await assistantStore(host.process.docs, host.userId).list())[0]!;
    await handleAssistant(host, 'assistant.open', { id: profile.id });
    await handleAssistant(host, 'assistant.open', { id: profile.id });
    expect(
      (await host.listSessions('w1')).filter((one) => one.sessionId === profile.sessionId),
    ).toHaveLength(1);
    expect(await policyFor(host, profile.sessionId)).toMatchObject({
      sandboxMode: 'read-only',
    });
    await handleAssistant(host, 'assistant.save', { ...profile, enabled: false });
    await expect(policyFor(host, profile.sessionId)).rejects.toThrow();
  });
});

it('机器人配置继承助理权限，不能通过通道请求扩大权限', async () => {
  await withHost(async (host) => {
    await provisionModel(host);
    await openWorkspace(host);
    await handleAssistant(host, 'assistant.save', {
      id: 'assistant',
      name: '助理',
      workspaceId: 'w1',
      enabled: true,
      sandboxMode: 'read-only',
    });
    const stop = await startConnectorServices(host);
    const configure = vi
      .spyOn(connectorManagerFor(host), 'configure')
      .mockResolvedValue({} as never);
    try {
      await handleConnector(host, 'connector.configure', {
        id: 'auth',
        draft: {
          assistantId: 'assistant',
          name: '飞书',
          workspaceId: 'untrusted',
          sandboxMode: 'workspace-write',
          receive: true,
          send: true,
          allowedSenders: ['member'],
          allowedGroups: [],
        },
      });
      expect(configure.mock.calls[0]?.[1]).toMatchObject({
        assistantId: 'assistant',
        workspaceId: 'w1',
        sandboxMode: 'read-only',
      });
    } finally {
      await stop();
    }
  });
});

it('旧助理会话失去归属后不能回退调用方权限', async () => {
  await withHost(async (host) => {
    await provisionModel(host);
    await openWorkspace(host);
    await handleAssistant(host, 'assistant.save', {
      id: 'assistant',
      name: '助理',
      workspaceId: 'w1',
      enabled: true,
      sandboxMode: 'read-only',
    });
    const profile = (await assistantStore(host.process.docs, host.userId).list())[0]!;
    await handleAssistant(host, 'assistant.open', { id: profile.id });
    await assistantStore(host.process.docs, host.userId).save(
      { ...profile, workspaceId: 'new' },
      profile.revision,
    );
    await expect(policyFor(host, profile.sessionId)).rejects.toThrow();
  });
});
it('等待交互期间拒绝修改助理工作区', async () => {
  await withHost(async (host) => {
    await provisionModel(host);
    await openWorkspace(host);
    await handleAssistant(host, 'assistant.save', {
      id: 'assistant',
      name: '助理',
      workspaceId: 'w1',
      enabled: true,
      sandboxMode: 'read-only',
    });
    const profile = (await assistantStore(host.process.docs, host.userId).list())[0]!;
    await handleAssistant(host, 'assistant.open', { id: profile.id });
    await openWorkspace(host, 'new');
    host.sessions.setPhase(profile.sessionId, 'needs-input');
    await expect(
      handleAssistant(host, 'assistant.save', { ...profile, workspaceId: 'new' }),
    ).rejects.toThrow();
    expect((await assistantStore(host.process.docs, host.userId).list())[0]?.workspaceId).toBe(
      'w1',
    );
    host.sessions.setPhase(profile.sessionId, 'idle');
    await handleAssistant(host, 'assistant.save', { ...profile, workspaceId: 'new' });
    expect((await assistantStore(host.process.docs, host.userId).list())[0]?.workspaceId).toBe(
      'new',
    );
  });
});

it('本地助理入口并发打开复用默认助理和持久会话', async () => {
  await withHost(async (host) => {
    await openWorkspace(host);
    const [first, second] = await Promise.all([
      handleAssistant(host, 'assistant.local', { workspaceId: 'w1' }),
      handleAssistant(host, 'assistant.local', { workspaceId: 'w1' }),
    ]);
    expect(second).toEqual(first);
    expect(await assistantStore(host.process.docs, host.userId).list()).toHaveLength(1);
    expect(await host.listSessions('w1')).toHaveLength(1);
  });
});

it('切换助理后再次进入侧栏复用已选择助理', async () => {
  await withHost(async (host) => {
    await provisionModel(host);
    await openWorkspace(host);
    await handleAssistant(host, 'assistant.local', { workspaceId: 'w1' });
    await handleAssistant(host, 'assistant.save', {
      id: 'other',
      name: '另一个助理',
      workspaceId: 'w1',
      enabled: true,
      sandboxMode: 'read-only',
    });
    const selected = await handleAssistant(host, 'assistant.open', { id: 'other' });
    expect(await handleAssistant(host, 'assistant.local', { workspaceId: 'w1' })).toEqual(selected);
  });
});
