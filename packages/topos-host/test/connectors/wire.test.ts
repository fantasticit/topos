import { expect, it } from 'vitest';
import type { ModelTransport } from '@topos/core';
import { ConnectorEngine, createConnectorStore } from '@topos/plugin-connectors';
import type { ConnectorAdapter } from '@topos/plugin-connectors';
import { createConnectorDispatch } from '@/connectors/dispatch.js';
import { readSessionLog } from '@/session-logs.js';
import { withHost, openWorkspace, provisionModel } from '../support.js';

it('真实宿主运行把来源记入会话日志，重建收件引擎不会重复调用模型', async () => {
  let requests = 0;
  const sent: string[] = [];
  const transport: ModelTransport = {
    id: 'connector-probe',
    async *stream() {
      requests += 1;
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text: '运行结果' };
      yield { type: 'stop', reason: 'end_turn' };
      yield {
        type: 'usage',
        usage: { inputTokens: 10, outputTokens: 3, cacheReadTokens: 0, cacheWriteTokens: 0 },
      };
    },
  };
  await withHost(
    async (host) => {
      await provisionModel(host);
      await openWorkspace(host);
      const store = createConnectorStore(host.process.docs, host.userId);
      await store.update((s) => {
        s.connections.push({
          id: 'c1',
          provider: 'probe',
          name: '测试',
          revision: 1,
          workspaceId: 'w1',
          receive: true,
          send: true,
          allowedSenders: ['u1'],
          allowedGroups: [],
          sandboxMode: 'read-only',
          health: 'ready',
        });
      });
      await store.writeSecret('c1', { token: 'token' });
      const adapter = {
        definition: { id: 'probe' },
        textLimit: 2000,
        send: async (_credential: unknown, _target: unknown, text: string) => {
          sent.push(text);
        },
      } as unknown as ConnectorAdapter;
      const engine = new ConnectorEngine(store, [adapter], createConnectorDispatch(host));
      await engine.ingest(
        'c1',
        [{ id: 'm1', sender: 'u1', conversation: 'u1', text: '请求', group: false }],
        'cursor',
      );
      await engine.drain();
      expect(sent).toEqual(['运行结果']);
      const state = await store.read();
      const records = await readSessionLog(host, 'w1', state.bindings[0]!.sessionId);
      expect(
        records.some(
          ({ value }) => value.type === 'user.message' && value.inputId === state.inbox[0]!.id,
        ),
      ).toBe(true);
      // 模拟 submit 已完成但收件回执未落盘的窗口。
      await store.update((s) => {
        s.inbox[0]!.state = 'running';
      });
      await new ConnectorEngine(store, [adapter], createConnectorDispatch(host)).drain();
      expect(requests).toBe(1);
      expect(sent).toHaveLength(1);
    },
    { transport },
  );
});
