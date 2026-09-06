import { createHash } from 'node:crypto';

import { expect, it, vi } from 'vitest';
import { openSessionContext } from '@topos/core';

import {
  cancelAutomationDelivery,
  flushAutomationDeliveries,
  registerAutomationDelivery,
  startAutomationDeliveries,
} from '@/connectors/automation.js';
import { connectorManagerFor } from '@/connectors/wiring.js';

import { openWorkspace, withHost } from '../support.js';

const result = {
  sessionId: 's1',
  workspaceId: 'w1',
  bindingId: 'b1',
  inputId: 'input-1',
};

async function prepareSettledResult(host: Parameters<typeof registerAutomationDelivery>[0]) {
  await openWorkspace(host);
  const session = openSessionContext(await host.workspaceOf('w1'), { sessionId: 's1' });
  await session.log.append([
    { type: 'user.message', text: '执行任务', inputId: 'input-1' },
    { type: 'assistant.message', text: '任务结果' },
    {
      type: 'run.settled',
      runId: 'run-1',
      status: 'ok',
      usage: {
        inputTokens: 1,
        outputTokens: 1,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        turns: 1,
        wallMs: 1,
      },
      steps: 1,
    },
  ]);
  session.dispose();
  const manager = connectorManagerFor(host);
  await manager.engine.store.update((state) => {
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
      sessionId: 's1',
      sender: 'u1',
      conversation: 'u1',
      group: false,
    });
  });
  return manager;
}

it('定时任务结束后把结果投递到原连接器会话并清理待发送记录', async () => {
  await withHost(async (host) => {
    const manager = await prepareSettledResult(host);
    const queue = vi.spyOn(manager.engine, 'queueDelivery').mockResolvedValue('delivery-1');
    const flush = vi.spyOn(manager.engine, 'flush').mockResolvedValue(undefined);

    await registerAutomationDelivery(host, result);
    await flushAutomationDeliveries(host);

    expect(queue).toHaveBeenCalledWith('b1', '任务结果', 'input-1');
    expect(flush).toHaveBeenCalledOnce();
    expect(await host.process.docs.list(`users/${host.userId}/connectors/results`)).toEqual([]);
  });
});

it('通知目标不可用时保留结果并标记原因，取消时删除记录', async () => {
  await withHost(async (host) => {
    await prepareSettledResult(host);
    const manager = connectorManagerFor(host);
    await manager.engine.store.update((state) => {
      state.bindings = [];
    });
    await registerAutomationDelivery(host, result);
    await flushAutomationDeliveries(host);

    const id = createHash('sha256').update(result.inputId).digest('hex');
    const key = `users/${host.userId}/connectors/results/${id}.json`;
    expect(JSON.parse((await host.process.docs.read(key))!)).toMatchObject({
      status: 'unavailable',
      output: '任务结果',
      reason: expect.any(String),
    });
    await flushAutomationDeliveries(host);
    await cancelAutomationDelivery(host, result.inputId);
    expect(await host.process.docs.read(key)).toBeNull();
  });
});

it('轮询器立即检查一次，停止时等待本轮结束', async () => {
  await withHost(async (host) => {
    const flush = vi.spyOn(connectorManagerFor(host).engine, 'flush').mockResolvedValue(undefined);
    const stop = startAutomationDeliveries(host);
    await stop();
    expect(flush).toHaveBeenCalledOnce();
  });
});
