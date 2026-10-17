import { expect, it } from 'vitest';

import { createDatabaseMessageBridge } from '@/surface/collaboration/database-bridge.js';

it('只处理当前不透明源页面的合法数据表请求，响应不含宿主凭据', async () => {
  const replies: unknown[] = [];
  const contentWindow = { postMessage: (value: unknown) => replies.push(value) };
  const calls: Array<{ method: string; params: unknown }> = [];
  const bridge = createDatabaseMessageBridge({
    contentWindow,
    nonce: 'session-nonce',
    pageId: 'page-1',
    client: {
      async callControl(method, params) {
        calls.push({ method, params });
        return [{ id: 'record-1' }];
      },
    },
  });
  const request = {
    channel: 'topos-page-database',
    nonce: 'session-nonce',
    id: 'request-1',
    method: 'query',
    args: { tableId: 'table-1' },
  };
  const event = { source: contentWindow, origin: 'null', data: request } as unknown as MessageEvent;
  await bridge({ ...event, source: {} } as MessageEvent);
  await bridge({ ...event, origin: 'https://127.0.0.1' } as MessageEvent);
  await bridge({ ...event, data: { ...request, nonce: 'other' } } as MessageEvent);
  await bridge({ ...event, data: { ...request, method: 'arbitrary' } } as MessageEvent);
  expect(calls).toEqual([]);
  await bridge(event);
  expect(calls).toEqual([
    { method: 'collab.table.query', params: { pageId: 'page-1', tableId: 'table-1' } },
  ]);
  expect(replies).toMatchObject([
    { channel: 'topos-page-database', id: 'request-1', ok: true, result: [{ id: 'record-1' }] },
  ]);
  expect(JSON.stringify(replies)).not.toContain('token');
});
