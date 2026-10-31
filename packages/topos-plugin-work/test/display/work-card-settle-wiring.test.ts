/**
 * 运行收场 / 起跑重发清单卡的**接线**：`workAgentExtension` 交出的 `settle` 在真实 `createAgent`
 * 的终态之前被调，`prepare` 在进入主循环之前被调（用户 2026-10-30 裁决 6），重发的卡走的是
 * 同一条事件出口；不给 `lifecycleId`（不装孤儿回收）也照装。
 *
 * 第三棒：起跑在 `prepare` 之后失败、或排在前面的扩展收场抛错时，`settle` 照样被调，卡头不永远转。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { beginRun, createAgent, type AgentExtension } from '@topos/core';
import type { AgentEvent } from '@topos/core/protocol';
import { WORK_CONFIG_KEY, workAgentExtension, workStoreFor } from '@/index';
import { WORK_CARD_EVENT } from '@/wire/events';

import { type AgentFixture, makeAgentFixture, textStep, userInput } from '@topos/core/testing';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

function lastCardIcon(events: readonly AgentEvent[]): unknown {
  const cards = events.flatMap((event) =>
    event.type === '$unknown' && event.unknownType === WORK_CARD_EVENT
      ? [(event.payload as { readonly display: { readonly icon?: string } }).display]
      : [],
  );
  return cards.at(-1)?.icon;
}

describe('运行收场重发清单卡', () => {
  it('进行中的本会话项：运行结束、终态之前卡头已停转', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const events: AgentEvent[] = [];
    const config = {
      events: (event: AgentEvent) => events.push(event),
      extensions: { [WORK_CONFIG_KEY]: {} },
    };
    const store = workStoreFor(fixture.run, config);
    if (store === undefined) {
      throw new Error('这条用例要一份工作项存储');
    }
    const created = await store.apply([
      {
        kind: 'create',
        item: {
          id: 'w1',
          title: '整理交付稿',
          status: 'in_progress',
          scope: 'session',
          assignee: { kind: 'self' },
          origin: { kind: 'model' },
        },
      },
    ]);
    expect(created.ok).toBe(true);
    // 还没有任何运行起跑：写入不记活。
    expect(lastCardIcon(events)).toBe('list-checks');

    const agent = createAgent(fixture.run, {
      modelName: 'm',
      deploymentMode: 'workspace-write',
      requiredEnforcement: 'full',
      agentExtensions: [workAgentExtension()],
      ...config,
    });
    await agent.start({ input: userInput('继续') });

    const finished = events.findIndex((event) => event.type === 'run.finished');
    expect(finished).toBeGreaterThan(-1);
    const started = events.findIndex((event) => event.type === 'run.started');
    expect(lastCardIcon(events.slice(0, started))).toBe('circle-notch');
    expect(lastCardIcon(events.slice(0, finished))).toBe('list-checks');
  });
});

/** 建一条进行中的本会话项，返回收帧数组与配置。 */
async function seededInProgress(one: AgentFixture) {
  const events: AgentEvent[] = [];
  const config = {
    events: (event: AgentEvent) => events.push(event),
    extensions: { [WORK_CONFIG_KEY]: {} },
  };
  const store = workStoreFor(one.run, config);
  if (store === undefined) {
    throw new Error('这条用例要一份工作项存储');
  }
  await store.apply([
    {
      kind: 'create',
      item: {
        id: 'w1',
        title: '整理交付稿',
        status: 'in_progress',
        scope: 'session',
        assignee: { kind: 'self' },
        origin: { kind: 'model' },
      },
    },
  ]);
  return { events, config };
}

describe('起跑失败与收场隔离（第三棒）', () => {
  it('起跑在工作项扩展 prepare 之后失败：它照样收场，卡头不永远转', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const { events, config } = await seededInProgress(fixture);
    const failing: AgentExtension = () => ({
      prepare: () => Promise.reject(new Error('后一条扩展起跑失败')),
    });

    await expect(
      createAgent(fixture.run, {
        modelName: 'm',
        deploymentMode: 'workspace-write',
        requiredEnforcement: 'full',
        agentExtensions: [workAgentExtension(), failing],
        ...config,
      }).start({ input: userInput('继续') }),
    ).rejects.toThrow('后一条扩展起跑失败');

    expect(events.map((event) => event.type)).not.toContain('run.started');
    expect(lastCardIcon(events)).toBe('list-checks');
  });

  it('全部 prepare 成功之后、主循环接管之前失败（认领源合成抛错）：工作项扩展照样收场', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const { events, config } = await seededInProgress(fixture);
    const failing: AgentExtension = () => ({
      claim: () => {
        throw new Error('认领源合成失败');
      },
    });

    await expect(
      createAgent(fixture.run, {
        modelName: 'm',
        deploymentMode: 'workspace-write',
        requiredEnforcement: 'full',
        agentExtensions: [workAgentExtension(), failing],
        ...config,
      }).start({ input: userInput('继续') }),
    ).rejects.toThrow('认领源合成失败');

    expect(lastCardIcon(events)).toBe('list-checks');
  });

  it('排在前面的扩展收场抛错：工作项扩展的收场照样被调，终态之前卡头已停转', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const { events, config } = await seededInProgress(fixture);
    const failing: AgentExtension = () => ({
      settle: () => Promise.reject(new Error('前一条扩展收场失败')),
    });

    await expect(
      createAgent(fixture.run, {
        modelName: 'm',
        deploymentMode: 'workspace-write',
        requiredEnforcement: 'full',
        agentExtensions: [failing, workAgentExtension()],
        ...config,
      }).start({ input: userInput('继续') }),
    ).rejects.toThrow('前一条扩展收场失败');

    const finished = events.findIndex((event) => event.type === 'run.finished');
    expect(finished).toBeGreaterThan(-1);
    expect(lastCardIcon(events.slice(0, finished))).toBe('list-checks');
  });
});

describe('工作项扩展自己的起跑半途失败', () => {
  it('记活之后重发卡时事件出口抛错：起跑失败，会话不再被记为在跑，之后的写入卡头不转', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const { events, config } = await seededInProgress(fixture);
    let explode = true;
    const thrown: Error[] = [];
    const guarded = {
      ...config,
      events: (event: AgentEvent) => {
        if (explode && event.type === '$unknown' && event.unknownType === WORK_CARD_EVENT) {
          const error = new Error('事件出口不可用');
          thrown.push(error);
          throw error;
        }
        config.events(event);
      },
    };

    const rejected = await createAgent(fixture.run, {
      modelName: 'm',
      deploymentMode: 'workspace-write',
      requiredEnforcement: 'full',
      agentExtensions: [workAgentExtension()],
      ...guarded,
    })
      .start({ input: userInput('继续') })
      .then(
        () => undefined,
        (error: unknown) => error,
      );
    expect(rejected).toBe(thrown[0]);
    // 撤销时重发也撞上同一个出口：那个错误不顶替原错误。
    expect(thrown.length).toBeGreaterThan(1);
    expect(events.map((event) => event.type)).not.toContain('run.started');

    explode = false;
    const store = workStoreFor(fixture.run, guarded);
    if (store === undefined) {
      throw new Error('这条用例要一份工作项存储');
    }
    const renamed = await store.apply([{ kind: 'update', id: 'w1', title: '整理终稿' }]);
    expect(renamed.ok).toBe(true);
    expect(lastCardIcon(events)).toBe('list-checks');
  });
});

describe('新一轮起跑重发清单卡', () => {
  it('上一轮收场后停在进行中：同一会话下一次运行起跑、模型尚未开口，卡头已重新转', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好'), textStep('接着来')] });
    const events: AgentEvent[] = [];
    const config = {
      modelName: 'm',
      deploymentMode: 'workspace-write' as const,
      requiredEnforcement: 'full' as const,
      agentExtensions: [workAgentExtension()],
      events: (event: AgentEvent) => events.push(event),
      extensions: { [WORK_CONFIG_KEY]: {} },
    };
    const store = workStoreFor(fixture.run, config);
    if (store === undefined) {
      throw new Error('这条用例要一份工作项存储');
    }
    await store.apply([
      {
        kind: 'create',
        item: {
          id: 'w1',
          title: '整理交付稿',
          status: 'in_progress',
          scope: 'session',
          assignee: { kind: 'self' },
          origin: { kind: 'model' },
        },
      },
    ]);
    await createAgent(fixture.run, config).start({ input: userInput('继续') });
    expect(lastCardIcon(events)).toBe('list-checks');
    const firstEnd = events.length;

    const second = beginRun(fixture.session, { runId: 'r2' });
    await createAgent(second, config).start({ input: userInput('再继续') });

    const run2 = events.slice(firstEnd);
    const modelSpoke = run2.findIndex((event) => event.type === 'message.delta');
    expect(modelSpoke).toBeGreaterThan(-1);
    expect(lastCardIcon(run2.slice(0, modelSpoke))).toBe('circle-notch');
    expect(lastCardIcon(run2)).toBe('list-checks');
  });
});
