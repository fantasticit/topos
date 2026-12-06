/**
 * 插话源（`SteerSource`）：运行进行中交上来的一句，在**下一次模型调用之前**并进当前这一轮。
 *
 * 守的不变量：
 *  - 工具调用进行中交上来的插话，等工具结果落盘之后才进历史（模型看到「工具结果 → 插话」）；
 *  - 模型已经收尾时还有插话，在同一轮里再走一步，不开新轮；
 *  - 插话照「模型可见即已记录」落进会话日志，并带投递方式。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { runAgentLoop } from '@/loop/run';
import type { TransportRequest } from '@/model/types';
import type { ModelMessage, ModelVisibleEvent, UserMessageEvent } from '@/session/types';

import {
  fakeTool,
  makeLoopFixture,
  textStep,
  toolStep,
  userInput,
  type LoopFixture,
} from './support';

let fixture: LoopFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

function sourceTypesOf(messages: readonly ModelMessage[]): readonly string[] {
  return messages.map((message) => message.origin.sourceType);
}

/** 一个可以随时往里放插话的源；每次被问都取走全部。 */
function steerBox() {
  let pending: ModelVisibleEvent[] = [];
  return {
    push(text: string): void {
      pending.push({ type: 'user.message', text, delivery: 'steer' });
    },
    source: (): readonly ModelVisibleEvent[] => {
      const taken = pending;
      pending = [];
      return taken;
    },
  };
}

describe('loop 插话', () => {
  it('工具进行中交上来的插话在工具结果之后、下一次模型调用之前进历史', async () => {
    fixture = await makeLoopFixture([toolStep([{ callId: 'c1', name: 'Probe' }]), textStep('好')]);
    const box = steerBox();
    const probe = fakeTool({
      name: 'Probe',
      reply: () => {
        box.push('别改 README，只改 docs 目录');
        return { ok: true, output: 'Probe 完成' };
      },
    });

    const result = await runAgentLoop({
      runId: 'run-steer-1',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [probe],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      input: userInput('改文档'),
      steer: box.source,
    });

    const second = (fixture.transport.requests as readonly TransportRequest[])[1];
    expect(sourceTypesOf(second?.messages ?? [])).toEqual([
      'user.message',
      'assistant.message',
      'tool.result',
      'user.message',
    ]);
    expect(JSON.stringify(second?.messages.at(-1))).toContain('别改 README，只改 docs 目录');
    expect(result.turns).toHaveLength(1);
    const logged = (await fixture.log.records())
      .map((record) => record.value)
      .filter((event): event is UserMessageEvent => event.type === 'user.message');
    expect(logged.map((event) => event.delivery)).toEqual([undefined, 'steer']);
  });

  it('模型已收尾时还有插话：同一轮再走一步，而不是结束运行', async () => {
    fixture = await makeLoopFixture([textStep('第一步'), textStep('按插话改了')]);
    const box = steerBox();
    let asked = 0;

    const result = await runAgentLoop({
      runId: 'run-steer-2',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      events: fixture.sink,
      input: userInput('开始'),
      steer: () => {
        asked += 1;
        if (asked === 1) {
          box.push('换个方向');
        }
        return box.source();
      },
    });

    expect(fixture.transport.requests).toHaveLength(2);
    expect(result.turns).toEqual([{ index: 0, steps: 2, outcome: 'completed', reason: undefined }]);
    const last = (fixture.transport.requests as readonly TransportRequest[])[1];
    expect(JSON.stringify(last?.messages.at(-1))).toContain('换个方向');
  });

  it('没有插话时插话源不改变运行：一步收尾', async () => {
    fixture = await makeLoopFixture([textStep('完成')]);

    const result = await runAgentLoop({
      runId: 'run-steer-3',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      events: fixture.sink,
      input: userInput('开始'),
      steer: () => [],
    });

    expect(fixture.transport.requests).toHaveLength(1);
    expect(result.turns).toHaveLength(1);
  });
});
