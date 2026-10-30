/**
 * 运行收场重发清单卡的**接线**：`workAgentExtension` 交出的 `settle` 在真实 `createAgent`
 * 的终态之前被调，重发的卡走的是同一条事件出口；不给 `lifecycleId`（不装孤儿回收）也照装。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { createAgent } from '@topos/core';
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
    expect(lastCardIcon(events)).toBe('circle-notch');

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
    expect(lastCardIcon(events.slice(0, finished))).toBe('list-checks');
  });
});
