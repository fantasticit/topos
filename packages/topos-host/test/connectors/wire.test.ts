import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, it } from 'vitest';
import type { ModelTransport } from '@topos/core';
import { ConnectorEngine, createConnectorStore } from '@topos/plugin-assistant-channels';
import type { ConnectorAdapter } from '@topos/plugin-assistant-channels';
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

it('入站附件落入绑定工作区，并以真实文件引用进入会话', async () => {
  const transport: ModelTransport = {
    id: 'connector-media-probe',
    async *stream() {
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text: '图片已收到' };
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
      await store.update((state) => {
        state.connections.push({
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
      const bytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47]);
      const blob = await host.process.blobs.put(bytes);
      const adapter = {
        definition: { id: 'probe' },
        textLimit: 2000,
        send: async () => undefined,
      } as unknown as ConnectorAdapter;
      const engine = new ConnectorEngine(store, [adapter], createConnectorDispatch(host));

      await engine.ingest(
        'c1',
        [
          {
            id: 'm1',
            sender: 'u1',
            conversation: 'u1',
            text: '看看这张图',
            group: false,
            attachments: [
              {
                locator: blob.locator,
                bytes: blob.bytes,
                mediaType: 'image/png',
                name: '微信图.png',
              },
            ],
          },
        ],
        'cursor',
      );
      await engine.drain();

      const state = await store.read();
      const records = await readSessionLog(host, 'w1', state.bindings[0]!.sessionId);
      const user = records.find(({ value }) => value.type === 'user.message')?.value;
      expect(user).toMatchObject({
        type: 'user.message',
        text: expect.stringContaining('@file{uploads/微信图.png|微信图.png}'),
      });
      const workspace = await host.workspaceOf('w1');
      expect(await readFile(path.join(workspace.scope.root, 'uploads', '微信图.png'))).toEqual(
        Buffer.from(bytes),
      );
    },
    { transport },
  );
});
