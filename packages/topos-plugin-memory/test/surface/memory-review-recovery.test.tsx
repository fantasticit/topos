// @vitest-environment jsdom
import { ConfigProvider } from 'antd';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeAgentFixture, type AgentFixture } from '@topos/core/testing';
import type { PluginControlContext } from '@topos/plugin-node-api';
import { memoryControl } from '@/node/control.js';
import { createNodeMemoryPersistence } from '@/node/persistence.js';
import { createMemoryPort } from '@/surface/data/memory-port.js';
import { MemoryCenter } from '@/surface/ui/MemoryCenter.js';

let fixture: AgentFixture | undefined;
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await fixture?.cleanup();
});

function contextOf(agent: AgentFixture): PluginControlContext {
  return {
    home: agent.runtime.home,
    runtime: agent.runtime,
    userId: agent.workspace.scope.userId,
    workspaceId: agent.workspace.scope.workspaceId,
    models: { require: async () => undefined, isBound: async () => true },
    capabilities: { isEnabled: async () => true, isAvailable: async () => true },
    workspace: {
      rootOf: async () => agent.workspace.scope.root,
      contextOf: async () => agent.workspace,
      deleteFile: async () => undefined,
      renameFile: async () => '',
    },
  };
}

describe('审核提交中断后的界面恢复接线', () => {
  it.each(['update', 'remove'] as const)(
    '%s 已写入后状态提交失败，刷新后仍可完成审核',
    async (operation) => {
      fixture = await makeAgentFixture({ attempts: [] });
      const persistence = createNodeMemoryPersistence(fixture.run);
      const original = await persistence.repository.create({ scope: 'workspace', text: '原记忆' });
      const proposal = await persistence.proposals.create({
        operation,
        target: { id: original.id, scope: 'workspace', expectedRevision: original.revision },
        ...(operation === 'update' ? { suggested: { text: '新记忆' } } : {}),
        reason: '更新项目约定',
        source: {
          sessionId: fixture.session.log.sessionId,
          runId: fixture.run.runId,
          fromSeq: 1,
          toSeq: 1,
          promptVersion: 'memory-organizer/1',
        },
      });
      const write = fixture.runtime.docs.write.bind(fixture.runtime.docs);
      let interrupt = true;
      vi.spyOn(fixture.runtime.docs, 'write').mockImplementation(async (...args) => {
        if (interrupt && args[0].includes('/proposals/')) {
          interrupt = false;
          throw new Error('模拟审核状态写入中断');
        }
        return write(...args);
      });
      const context = contextOf(fixture);
      const call = vi.fn((method: string, params: Readonly<Record<string, unknown>> = {}) =>
        memoryControl.handle(context, method, params),
      );
      const port = createMemoryPort({ call }, fixture.workspace.scope.workspaceId);
      render(
        <ConfigProvider button={{ autoInsertSpace: false }}>
          <MemoryCenter port={port} />
        </ConfigProvider>,
      );
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: '应用' }));
      await waitFor(() =>
        expect(document.querySelector('[data-memory-operation-error]')).not.toBeNull(),
      );
      expect((await persistence.proposals.get(proposal.id))?.status).toBe('pending');
      expect(await persistence.repository.history('workspace', original.id)).toHaveLength(2);
      await user.click(document.querySelector('[data-memory-refresh]')!);
      await waitFor(() =>
        expect(document.querySelector('[data-memory-operation-error]')).toBeNull(),
      );
      const apply = screen.getByRole('button', { name: '应用' });
      await waitFor(() => expect((apply as HTMLButtonElement).disabled).toBe(false));
      await user.click(apply);
      await waitFor(async () =>
        expect((await persistence.proposals.get(proposal.id))?.status).toBe('accepted'),
      );
      expect(await persistence.repository.history('workspace', original.id)).toHaveLength(2);
      expect(
        call.mock.calls.filter(([method]) => method === 'memory.proposals.accept'),
      ).toHaveLength(2);
    },
  );
});
