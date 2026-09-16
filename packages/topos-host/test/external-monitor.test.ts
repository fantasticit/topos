import { expect, it } from 'vitest';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';
import { ToposHost } from '@/host.js';
import { handleExternalAgent } from '@/external-agent-rpc.js';
import { externalRuntimeFor } from '@/external-agent-runtime.js';
import type { AgentEnvelope } from '@/types.js';
import { mixedSupervisor } from '@test/external-conversation-fixture.js';
import { pollExternal } from '@test/external-poll.js';
import { disposeTestHost, tempHome } from '@test/support.js';

it('正式执行持久化后推送监控版本，工作区查询与宿主重建保持实例隔离', async () => {
  const home = await tempHome();
  const { supervisor } = mixedSupervisor(createNodeProcessSupervisor());
  const host = new ToposHost({ home, homedir: home, externalSupervisor: supervisor });
  const envelopes: AgentEnvelope[] = [];
  host.onEnvelope((event) => envelopes.push(event));
  try {
    await host.createWorkspace('workspace', '工作空间');
    host.selectWorkspace('workspace');
    await host.createSession('owner', 'workspace');
    await host.submit('owner', '@agent{codex} 执行检查', 'read-only');
    await pollExternal(
      async () => (await externalRuntimeFor(host).manager.repository.list('owner'))[0]?.status,
    ).toBe('completed');
    const snapshot = (await handleExternalAgent(host, 'external-agent.monitor', {
      workspaceId: 'workspace',
    })) as {
      epoch: string;
      version: number;
      items: { id: string; status: string; ownerSessionId: string }[];
    };
    expect(snapshot.items).toHaveLength(1);
    expect(snapshot.items[0]).toMatchObject({ status: 'completed', ownerSessionId: 'owner' });
    expect(
      envelopes.some(
        (event) =>
          event.type === 'external-monitor' &&
          event.version === snapshot.version &&
          event.epoch === snapshot.epoch,
      ),
    ).toBe(true);
    expect(
      await handleExternalAgent(host, 'external-agent.monitor', { workspaceId: 'other' }),
    ).toMatchObject({ items: [] });
    expect(
      await handleExternalAgent(host, 'external-agent.monitor', {
        workspaceId: 'workspace',
        epoch: snapshot.epoch,
        after: snapshot.version,
      }),
    ).toMatchObject({ reset: false, items: [] });
    expect(
      await handleExternalAgent(host, 'external-agent.monitor', {
        workspaceId: 'workspace',
        epoch: 'old-process',
        cursor: snapshot.items[0]!.id,
      }),
    ).toMatchObject({ reset: true, items: snapshot.items });
  } finally {
    await host.closeExternalAgents();
    await disposeTestHost(host, home);
  }
});
