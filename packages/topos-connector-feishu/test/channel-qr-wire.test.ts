import { expect, it, vi } from 'vitest';
import {
  ConnectorEngine,
  ConnectorManager,
  createConnectorStore,
} from '@topos/plugin-assistant-channels';
import { createFeishuAdapter } from '@/channel-adapter.js';

it('飞书扫码通过实际适配器与管理器保存独立通道，禁止界面扩大允许成员', async () => {
  vi.useFakeTimers();
  try {
    const files = new Map<string, string>();
    const docs = {
      read: async (key: string) => files.get(key) ?? null,
      write: async (key: string, value: string) => {
        files.set(key, value);
      },
    };
    const results = [
      { supported_auth_methods: ['client_secret'] },
      {
        device_code: 'device',
        verification_uri_complete: 'https://open.feishu.cn/page/openclaw?code=public',
        expires_in: 600,
        interval: 5,
      },
      { client_id: 'app', client_secret: 'private-secret', user_info: { open_id: 'owner' } },
    ];
    const fetcher = vi.fn(async () => new Response(JSON.stringify(results.shift())));
    const store = createConnectorStore(docs, 'local');
    const adapter = createFeishuAdapter(
      docs,
      'users/local/channels',
      undefined,
      fetcher as typeof fetch,
    );
    const manager = new ConnectorManager(new ConnectorEngine(store, [adapter], vi.fn()));
    const auth = await manager.begin('feishu', {});
    expect(auth.status).toBe('waiting');
    vi.advanceTimersByTime(5000);
    expect((await manager.poll(auth.id)).account).toBe('owner');
    const connection = await manager.configure(auth.id, {
      assistantId: 'assistant',
      name: '飞书',
      workspaceId: 'w',
      sandboxMode: 'read-only',
      allowedSenders: ['intruder'],
      allowedGroups: [],
      receive: true,
      send: true,
    });
    expect(connection).toMatchObject({
      provider: 'feishu',
      assistantId: 'assistant',
      allowedSenders: ['owner'],
    });
    expect(await store.readSecret(connection.id)).toEqual({
      appId: 'app',
      appSecret: 'private-secret',
    });
    expect(JSON.stringify(await manager.list())).not.toContain('private-secret');
  } finally {
    vi.useRealTimers();
  }
});
