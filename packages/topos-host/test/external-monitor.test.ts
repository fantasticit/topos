import { expect, it } from 'vitest';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';
import { ToposHost } from '@test/test-host.js';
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

it('正式 RPC 的暂停与补读受会话作用域约束，恢复不重放已完成任务', async () => {
  const home = await tempHome();
  const fixture = mixedSupervisor(createNodeProcessSupervisor());
  const host = new ToposHost({ home, homedir: home, externalSupervisor: fixture.supervisor });
  try {
    await host.createWorkspace('workspace');
    host.selectWorkspace('workspace');
    await host.createSession('owner', 'workspace');
    await host.submit('owner', '@agent{codex} PUBLIC_REFERENCE', 'read-only');
    const runtime = externalRuntimeFor(host);
    await pollExternal(
      async () => (await runtime.manager.repository.list('owner'))[0]?.status,
    ).toBe('completed');
    const task = (await runtime.manager.repository.list('owner'))[0]!;
    const scope = { sessionId: 'owner', workspaceId: 'workspace', taskId: task.id };
    for (const [method, field] of [
      ['external-agent.continuation-pause', 'continuationPaused'],
      ['external-agent.handoffs-pause', 'handoffsPaused'],
    ] as const) {
      await expect(
        handleExternalAgent(host, method, { ...scope, paused: 'true' }),
      ).rejects.toThrow();
      await handleExternalAgent(host, method, { ...scope, paused: true });
      expect(await runtime.manager.repository.get(task.id)).toMatchObject({ [field]: true });
      await expect(
        handleExternalAgent(host, method, { ...scope, sessionId: 'another-owner', paused: false }),
      ).rejects.toThrow();
      expect(await runtime.manager.repository.get(task.id)).toMatchObject({ [field]: true });
      await handleExternalAgent(host, method, { ...scope, paused: false });
      expect(await runtime.manager.repository.get(task.id)).toMatchObject({ [field]: false });
    }
    const page = (await handleExternalAgent(host, 'external-agent.read-conversation', scope)) as {
      messages: { id: string; text: string }[];
    };
    expect(page.messages).toEqual(
      expect.arrayContaining([expect.objectContaining({ text: 'CODEX_REPLY' })]),
    );
    const message = page.messages.find((item) => item.text === 'CODEX_REPLY')!;
    expect(
      await handleExternalAgent(host, 'external-agent.read-conversation', {
        ...scope,
        messageId: message.id,
        offset: 6,
      }),
    ).toMatchObject({ messages: [{ id: message.id, text: 'REPLY' }] });
    await expect(
      handleExternalAgent(host, 'external-agent.resume-pending', {
        ...scope,
        instructionId: task.turns!.at(-1)!.id,
      }),
    ).rejects.toThrow();
    await expect(
      handleExternalAgent(host, 'external-agent.resume-pending', {
        ...scope,
        confirmed: true,
        instructionId: task.turns!.at(-1)!.id,
      }),
    ).rejects.toThrow();
    expect(fixture.starts).toHaveLength(1);
    expect((await runtime.manager.repository.get(task.id)).queue).toEqual([]);
  } finally {
    await host.closeExternalAgents();
    await disposeTestHost(host, home);
  }
});
