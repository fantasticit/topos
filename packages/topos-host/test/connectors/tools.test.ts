import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { InputResponder } from '@topos/core';
import {
  createConnectorStore,
  type ConnectorAttachment,
  type ConnectorProvider,
} from '@topos/plugin-assistant-channels';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { expect, it, vi } from 'vitest';

import { connectorTools } from '@/connectors/tools.js';
import { connectorManagerFor } from '@/connectors/wiring.js';

import { openWorkspace, withHost } from '../support.js';

async function seedBinding(
  host: Parameters<Parameters<typeof withHost>[0]>[0],
  provider = 'feishu',
) {
  await openWorkspace(host);
  const store = createConnectorStore(host.process.docs, host.userId);
  await store.update((state) => {
    state.connections.push({
      id: 'c1',
      provider,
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
  const registry = createPluginContributionRegistry();
  const provider: ConnectorProvider = {
    version: '1.0.0',
    definition: {
      id: 'fixture-media',
      name: 'Fixture Media',
      description: '测试媒体消息通道',
      auth: 'credentials',
      capabilities: {
        receiveTasks: true,
        reply: true,
        sendProactive: 'supported',
        groups: false,
        media: { inbound: ['image'], outbound: ['image'] },
      },
    },
    createAdapter: () => ({
      definition: provider.definition,
      textLimit: 1000,
      authorize: async (id) => ({
        state: { id, provider: 'fixture-media', status: 'waiting', expiresAt: Date.now() + 1000 },
        poll: async () => ({ status: 'waiting' }),
        close: () => undefined,
      }),
      receive: async (_credential, cursor) => ({ messages: [], cursor }),
      send: async () => undefined,
    }),
  };
  registry.register(
    { id: '@fixture/channels', version: '1.0.0', generation: 1 },
    'provided-slot',
    '@topos/plugin-assistant-channels.connectors',
    { cardinality: 'many', scope: 'process' },
  );
  registry.register(
    { id: '@fixture/media', version: '1.0.0', generation: 1 },
    'consumed-slot',
    '@topos/plugin-assistant-channels.connectors',
    provider,
  );
  await withHost(
    async (host) => {
      await seedBinding(host, 'fixture-media');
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
    },
    { pluginContributions: registry },
  );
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

/*
 * **「当前会话是哪个目标」算得出来，就得交给模型。**
 *
 * 实测事故（`openspec/changes/topos-external-agent/diagnosis-image-delivery.md`）：可用目标里
 * 有三个不透明的 hex id，其中两个 `conversation` 一模一样（同一个人、同一个连接，
 * 换过一次工作区就多出一条历史绑定，而**没有任何一处会删旧的**）。模型只能猜，
 * 而 `Binding.sessionId` 一直算得出来——只是被 `map` 掉了。
 *
 * 断的是**数据**不是文案：目标表里那一格 `current` 该是 true 的只有一个，就是当前会话那条。
 */
it('可用目标里标得出哪一个是当前会话', async () => {
  await withHost(async (host) => {
    await seedBinding(host);
    await createConnectorStore(host.process.docs, host.userId).update((state) => {
      state.bindings.push({ ...state.bindings[0]!, id: 'legacy', sessionId: 'old-session' });
    });
    const [send] = await connectorTools(
      host,
      'w1',
      vi.fn() as InputResponder,
      new AbortController().signal,
      'connector-b1',
    );

    const listed = JSON.parse(/\[.*\]/su.exec(send?.description ?? '')?.[0] ?? '[]') as readonly {
      id: string;
      current?: boolean;
    }[];
    expect(listed.map((one) => one.id)).toEqual(['b1', 'legacy']);
    expect(listed.filter((one) => one.current === true).map((one) => one.id)).toEqual(['b1']);
  });
});

/*
 * **五种失败不许塌成同一句话。**
 *
 * `catch {}` 把越界路径 / 文件不存在 / 超 100 MB / 连接器不支持该类型 / 写入失败全吞了，
 * 回的是同一句「请确认文件位于当前工作区、大小不超过 100 MB，且连接器支持该文件类型」。
 * 实测那一轮里模型因此定不了因，只能换个目标反复试——试出来的"通了"是运气，不是诊断。
 *
 * 这一条**不钉任何一个词**：只要求两种不同的失败给出两句不同的话。钉词的用例只会让
 * 下一次改文案连带改用例，而"分得清"才是这里真正要守的东西。
 */
it('两种不同的附件失败给出两句不同的话', async () => {
  await withHost(async (host) => {
    await seedBinding(host);
    const [send] = await connectorTools(
      host,
      'w1',
      vi.fn() as InputResponder,
      new AbortController().signal,
      'connector-b1',
    );

    const missing = await send?.execute(
      { target: 'b1', files: ['out/根本没有.png'] },
      undefined as never,
    );
    const outside = await send?.execute(
      { target: 'b1', files: ['../../越界.png'] },
      undefined as never,
    );

    expect(missing).toMatchObject({ ok: false });
    expect(outside).toMatchObject({ ok: false });
    expect((outside as { output: string }).output).not.toBe((missing as { output: string }).output);
  });
});
