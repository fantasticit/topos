import { expect, it } from 'vitest';
import { openMessageBridge } from '@/node/message-bridge.js';

it('桥接拒绝无凭据请求，调用绑定处理器并在关闭后撤销访问', async () => {
  const received: unknown[] = [];
  const bridge = await openMessageBridge(async (name, args) => {
    received.push([name, args]);
    return { ok: true };
  });
  try {
    const message = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'conversation_read', arguments: {} },
    });
    expect((await fetch(bridge.url, { method: 'POST', body: message })).status).toBe(401);
    const response = await fetch(bridge.url, {
      method: 'POST',
      body: message,
      headers: { Authorization: `Bearer ${bridge.token}`, 'Content-Type': 'application/json' },
    });
    expect(((await response.json()) as { result: { isError?: boolean } }).result.isError).not.toBe(
      true,
    );
    expect(received).toEqual([['conversation_read', {}]]);
  } finally {
    await bridge.close();
  }
  await expect(fetch(bridge.url)).rejects.toThrow();
});
