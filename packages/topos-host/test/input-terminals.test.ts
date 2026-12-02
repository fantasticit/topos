import { describe, expect, it } from 'vitest';
import { openSessionLog, type SessionEvent } from '@topos/core';
import { createPluginAgentAccess } from '@/plugin-agent-access.js';
import { makeAgentFixture } from '@topos/core/testing';
import type { ToposHost } from '@/host.js';

describe('可恢复的通用终态读取', () => {
  it('分页、追加和重建端口都沿日志游标续读，工作区不混用', async () => {
    const fixture = await makeAgentFixture({ attempts: [] });
    const workspace = fixture.workspace;
    const workspaceId = workspace.workspaceId;
    const host = {
      workspaceOf: async (id: string) => {
        if (id !== workspaceId) {
          throw new Error('工作区不存在');
        }
        return workspace;
      },
    } as unknown as ToposHost;
    try {
      const log = openSessionLog({ store: workspace.events, sessionId: 'terminal-session' });
      const append = async (id: string, status: string) =>
        log.append([
          { type: 'user.message', inputId: id, text: '输入' },
          { type: 'run.settled', runId: id, status, at: 100 },
        ] as unknown as SessionEvent[]);
      await append('a', 'ok');
      await append('b', 'error');
      const read = createPluginAgentAccess(host).readTerminals!;
      const first = await read({ workspaceId, limit: 1 });
      expect(first.terminals.map((one) => one.inputId)).toEqual(['a']);
      const second = await read({ workspaceId, cursor: first.cursor });
      expect(second.terminals.map((one) => one.status)).toEqual(['error']);
      await append('c', 'interrupted');
      const resumed = await createPluginAgentAccess(host).readTerminals!({
        workspaceId,
        cursor: second.cursor,
      });
      expect(resumed.terminals.map((one) => one.inputId)).toEqual(['c']);
      expect(
        await createPluginAgentAccess(host).readInputOutcome(workspaceId, 'terminal-session', 'c'),
      ).toMatchObject({ status: 'interrupted', runId: 'c', settledAt: 100 });
      expect((await read({ workspaceId, from: 'latest' })).terminals).toEqual([]);
      await expect(read({ workspaceId: 'other', cursor: resumed.cursor })).rejects.toThrow();
      await expect(read({ workspaceId, signal: AbortSignal.abort() })).rejects.toThrow();
      await log.append([{ type: 'user.message', inputId: 'd', text: '输入' }]);
      const boundary = await read({ workspaceId, from: 'latest' });
      await log.append([
        { type: 'run.settled', runId: 'd', status: 'ok' },
      ] as unknown as SessionEvent[]);
      expect(
        (await read({ workspaceId, cursor: boundary.cursor })).terminals.map((one) => one.inputId),
      ).toEqual(['d']);
    } finally {
      await fixture.cleanup();
    }
  });
});
