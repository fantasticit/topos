/**
 * **归档、恢复、永久删除都要告诉所有连着的客户端。**
 *
 * 同一个后台服务可以同时连着好几扇窗口（主窗口、只放一条任务的任务窗口）。一扇窗口里
 * 归档了任务，别的窗口只有收到这条失效通知才会重读任务清单——否则另一扇窗口里那条任务
 * 照常可写，直到用户手动刷新。
 */
import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import type { AgentEnvelope } from '@/types.js';

import { openWorkspace, withHost } from './support.js';

async function call(
  host: Parameters<typeof dispatchControl>[0],
  method: string,
  params: Record<string, unknown>,
): Promise<{ error?: unknown }> {
  return (await dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params })) as never;
}

const sessionsChanged = (received: readonly AgentEnvelope[]) =>
  received.filter((one) => one.type === 'catalog' && one.change === 'sessions').length;

describe('任务清单变化的广播', () => {
  it('归档、恢复、永久删除各发一次任务清单失效', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('s1', 'w1');
      const received: AgentEnvelope[] = [];
      const stop = host.onEnvelope((envelope) => received.push(envelope));

      expect((await call(host, 'session.archive', { sessionId: 's1' })).error).toBeUndefined();
      expect(sessionsChanged(received)).toBe(1);

      const ref = { sessionId: 's1', workspaceId: 'w1' };
      expect((await call(host, 'session.unarchive', ref)).error).toBeUndefined();
      expect(sessionsChanged(received)).toBe(2);

      await call(host, 'session.archive', { sessionId: 's1' });
      expect((await call(host, 'session.delete-archived', ref)).error).toBeUndefined();
      expect(sessionsChanged(received)).toBe(4);
      stop();
    });
  });

  it('被守卫拒掉的永久删除不广播', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('s1', 'w1');
      const received: AgentEnvelope[] = [];
      const stop = host.onEnvelope((envelope) => received.push(envelope));
      const refused = await call(host, 'session.delete-archived', {
        sessionId: 's1',
        workspaceId: 'w1',
      });
      expect(refused.error).toBeDefined();
      expect(sessionsChanged(received)).toBe(0);
      stop();
    });
  });
});
