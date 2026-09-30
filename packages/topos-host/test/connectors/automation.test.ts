import type { ToposHost } from '@/host.js';
import { createHash } from 'node:crypto';

import { expect, it, vi } from 'vitest';
import { openSessionContext } from '@topos/core';

import {
  cancelAutomationDelivery,
  flushAutomationDeliveries,
  registerAutomationDelivery,
  startAutomationDeliveries,
} from '@topos/plugin-automation/node/delivery';
import { connectorManagerFor } from '@/connectors/wiring.js';

import { openWorkspace } from '../support.js';
import { withFixtureConnectorHost } from './provider-fixture.js';

const result = {
  sessionId: 's1',
  workspaceId: 'w1',
  bindingId: 'b1',
  inputId: 'input-1',
};

async function prepareSettledResult(host: ToposHost) {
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
      provider: 'fixture',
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
  await withFixtureConnectorHost(async (host) => {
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
  await withFixtureConnectorHost(async (host) => {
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
  await withFixtureConnectorHost(async (host) => {
    const flush = vi.spyOn(connectorManagerFor(host).engine, 'flush').mockResolvedValue(undefined);
    const stop = startAutomationDeliveries(host);
    await stop();
    expect(flush).toHaveBeenCalledOnce();
  });
});

/**
 * **一条投不出去的结果不许卡住后面所有的。**
 *
 * `queueDelivery` 在收件目标不在白名单时是抛异常的，而这里既没有逐条的 try/catch，
 * 外层 `startAutomationDeliveries` 又用 `.catch(() => undefined)` 把它吞掉——于是排在
 * 它后面的待投递结果一条都不处理，每两秒重来一次、永远卡在同一条上，且没有任何日志。
 *
 * 判据是两条：坏的那条要**落地成可解释的状态**（不能每轮重来），好的那条要**照常投出去**。
 * 两条一起断言，是因为 `docs.list` 的顺序由散列决定——只断言其中一条，会得到一个
 * 看运气的用例。
 */
it('某条结果的收件目标不再允许时，不影响同一轮其余结果的投递', async () => {
  await withFixtureConnectorHost(async (host) => {
    const manager = await prepareSettledResult(host);
    const session = openSessionContext(await host.workspaceOf('w1'), { sessionId: 's1' });
    await session.log.append([
      { type: 'user.message', text: '第二件任务', inputId: 'input-2' },
      { type: 'assistant.message', text: '第二件结果' },
      {
        type: 'run.settled',
        runId: 'run-2',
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
    await manager.engine.store.update((state) => {
      // b1 的收件人不再在白名单里：连接与绑定都还在，`queueDelivery` 会抛。
      state.connections[0]!.allowedSenders = [];
      state.connections.push({
        id: 'c2',
        provider: 'fixture',
        name: '微信二号',
        revision: 1,
        workspaceId: 'w1',
        receive: true,
        send: true,
        allowedSenders: ['u2'],
        allowedGroups: [],
        sandboxMode: 'workspace-write',
        health: 'ready',
      });
      state.bindings.push({
        id: 'b2',
        connectionId: 'c2',
        workspaceId: 'w1',
        sessionId: 's1',
        sender: 'u2',
        conversation: 'u2',
        group: false,
      });
    });
    const queue = vi.spyOn(manager.engine, 'queueDelivery');

    await registerAutomationDelivery(host, result);
    await registerAutomationDelivery(host, { ...result, bindingId: 'b2', inputId: 'input-2' });
    await flushAutomationDeliveries(host);

    expect(queue).toHaveBeenCalledWith('b2', '第二件结果', 'input-2');
    const blocked = `users/${host.userId}/connectors/results/${createHash('sha256').update('input-1').digest('hex')}.json`;
    expect(JSON.parse((await host.process.docs.read(blocked))!)).toMatchObject({
      status: 'unavailable',
      output: '任务结果',
    });
  });
});

/**
 * **"提供方暂时不在"不是终态。**
 *
 * 逐条隔离之后，任何来自 `queueDelivery` 的异常都会把这条结果落成 `unavailable`，
 * 而那是要用户手工"重新选择连接器会话"才能收场的一档。插件重载窗口里提供方短暂缺席
 * 也会撞进这条路——一次重载就把在途的结果全变成待人工处理，代价与原因完全不相称。
 *
 * 收件目标被删/不获准才是终态；提供方不在，下一轮再试。
 */
it('提供方暂时不在时保留待投递记录，等它回来再投', async () => {
  await withFixtureConnectorHost(async (host) => {
    const manager = await prepareSettledResult(host);
    await manager.engine.store.update((state) => {
      // 注册表里没有这个提供方：插件被停用或正在重载时就是这个形态。
      state.connections[0]!.provider = 'retired';
    });
    await registerAutomationDelivery(host, result);

    await flushAutomationDeliveries(host);

    const key = `users/${host.userId}/connectors/results/${createHash('sha256').update(result.inputId).digest('hex')}.json`;
    expect(JSON.parse((await host.process.docs.read(key))!)).toEqual(result);
  });
});
