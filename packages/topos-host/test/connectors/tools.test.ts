import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { InputResponder } from '@topos/core';
import { createConnectorStore, type ConnectorAttachment } from '@topos/plugin-assistant-channels';
import { expect, it, vi } from 'vitest';

import { connectorTools } from '@/connectors/tools.js';
import { connectorManagerFor } from '@/connectors/wiring.js';

import { openWorkspace, withHost } from '../support.js';

async function seedBinding(host: Parameters<Parameters<typeof withHost>[0]>[0]) {
  await openWorkspace(host);
  const store = createConnectorStore(host.process.docs, host.userId);
  await store.update((state) => {
    state.connections.push({
      id: 'c1',
      provider: 'weixin',
      name: '微信',
      revision: 1,
      workspaceId: 'w1',
      receive: true,
      send: true,
      allowedSenders: ['u1'],
      allowedGroups: [],
      sandboxMode: 'workspace-write',
      health: 'ready',
    });
    state.bindings.push({
      id: 'b1',
      connectionId: 'c1',
      workspaceId: 'w1',
      sessionId: 'connector-b1',
      sender: 'u1',
      conversation: 'u1',
      group: false,
    });
  });
}

it('连接器来源会话回复原目标时不再逐条请求桌面确认', async () => {
  await withHost(async (host) => {
    await seedBinding(host);
    const manager = connectorManagerFor(host);
    const queue = vi.spyOn(manager.engine, 'queueDelivery').mockResolvedValue('d1');
    vi.spyOn(manager.engine, 'flush').mockResolvedValue(undefined);
    const ask = vi.fn(async () => ({ outcome: 'cancelled' })) as InputResponder;
    const [send] = await connectorTools(
      host,
      'w1',
      ask,
      new AbortController().signal,
      'connector-b1',
    );

    await expect(
      send?.execute({ target: 'b1', text: '任务结果' }, undefined as never),
    ).resolves.toMatchObject({ ok: true });
    expect(ask).not.toHaveBeenCalled();
    expect(queue.mock.calls[0]?.slice(0, 2)).toEqual(['b1', '任务结果']);
  });
});

it('连接器来源会话发送到其他绑定仍需桌面确认', async () => {
  await withHost(async (host) => {
    await seedBinding(host);
    const store = createConnectorStore(host.process.docs, host.userId);
    await store.update((state) => {
      state.bindings.push({
        id: 'b2',
        connectionId: 'c1',
        workspaceId: 'w1',
        sessionId: 'connector-b2',
        sender: 'u2',
        conversation: 'u2',
        group: false,
      });
    });
    const manager = connectorManagerFor(host);
    const queue = vi.spyOn(manager.engine, 'queueDelivery').mockResolvedValue('d1');
    const ask = vi.fn(async () => ({ outcome: 'cancelled' })) as InputResponder;
    const [send] = await connectorTools(
      host,
      'w1',
      ask,
      new AbortController().signal,
      'connector-b1',
    );

    await expect(
      send?.execute({ target: 'b2', text: '跨会话消息' }, undefined as never),
    ).resolves.toMatchObject({ ok: false });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(queue).not.toHaveBeenCalled();
  });
});

it('连接器发送工具能把工作区图片交给媒体发送链路', async () => {
  await withHost(async (host) => {
    await seedBinding(host);
    const workspace = await host.workspaceOf('w1');
    const outputDir = path.join(workspace.scope.root, 'out');
    await mkdir(outputDir, { recursive: true });
    const image = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    await writeFile(path.join(outputDir, '架构图.png'), image);
    const manager = connectorManagerFor(host);
    const queue = vi.spyOn(manager.engine, 'queueDelivery').mockResolvedValue('d1');
    vi.spyOn(manager.engine, 'flush').mockResolvedValue(undefined);
    const ask = vi.fn(async () => ({ outcome: 'cancelled' })) as InputResponder;
    const [send] = await connectorTools(
      host,
      'w1',
      ask,
      new AbortController().signal,
      'connector-b1',
    );

    await expect(
      send?.execute({ target: 'b1', files: ['out/架构图.png'] }, undefined as never),
    ).resolves.toMatchObject({ ok: true });
    expect(ask).not.toHaveBeenCalled();
    const attachments = queue.mock.calls[0]?.[3] as readonly ConnectorAttachment[];
    expect(attachments).toMatchObject([
      { name: '架构图.png', mediaType: 'image/png', bytes: image.byteLength },
    ]);
    await expect(host.process.blobs.get(attachments[0]!.locator)).resolves.toEqual(
      Uint8Array.from(image),
    );
  });
});

it('同一微信目标的历史绑定不被误判成跨会话发送', async () => {
  await withHost(async (host) => {
    await seedBinding(host);
    await createConnectorStore(host.process.docs, host.userId).update((state) => {
      state.bindings.push({ ...state.bindings[0]!, id: 'legacy', sessionId: 'old-session' });
    });
    const manager = connectorManagerFor(host);
    const queue = vi.spyOn(manager.engine, 'queueDelivery').mockResolvedValue('d1');
    vi.spyOn(manager.engine, 'flush').mockResolvedValue(undefined);
    const ask = vi.fn(async () => ({ outcome: 'cancelled' })) as InputResponder;
    const [send] = await connectorTools(
      host,
      'w1',
      ask,
      new AbortController().signal,
      'connector-b1',
    );
    await expect(
      send?.execute({ target: 'legacy', text: '结果' }, undefined as never),
    ).resolves.toMatchObject({ ok: true });
    expect(ask).not.toHaveBeenCalled();
    expect(queue.mock.calls[0]?.[0]).toBe('b1');
  });
});

it.each(['connectionId', 'conversation', 'sender', 'group'] as const)(
  '历史绑定的 %s 不同时仍要求确认',
  async (field) => {
    await withHost(async (host) => {
      await seedBinding(host);
      await createConnectorStore(host.process.docs, host.userId).update((state) => {
        const other = { ...state.bindings[0]!, id: 'other', sessionId: 'old-session' };
        if (field === 'group') {
          other.group = true;
        } else {
          other[field] = 'different';
        }
        state.bindings.push(other);
      });
      const manager = connectorManagerFor(host);
      const queue = vi.spyOn(manager.engine, 'queueDelivery');
      const ask = vi.fn(async () => ({ outcome: 'cancelled' })) as InputResponder;
      const [send] = await connectorTools(
        host,
        'w1',
        ask,
        new AbortController().signal,
        'connector-b1',
      );
      await expect(
        send?.execute({ target: 'other', text: '结果' }, undefined as never),
      ).resolves.toMatchObject({ ok: false });
      expect(ask).toHaveBeenCalledTimes(1);
      expect(queue).not.toHaveBeenCalled();
    });
  },
);
