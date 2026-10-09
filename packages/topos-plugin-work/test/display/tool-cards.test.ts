/**
 * 工作项工具卡的吸收卡（design §23.9「工具卡吸收」）：三件工具成功完成时，owner 发一张同键
 * 展示卡吸收原工具卡，内容是回查到的标题与中文状态词；回查不到就不发，原工具卡照常显示。
 * 卡写成会话事件并封存描述符——回放只读它，不查询在线插件。
 */
import { afterEach, describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@core/model/types';
import { replayEvents } from '@core/session/replay';
import type { SessionEvent } from '@core/session/types';

import {
  WORK_CONFIG_KEY,
  workInjectionInterceptor,
  workStoreFor,
  workToolExtension,
} from '@/index';
import { toolCardSummaryOf } from '@/tool-cards';
import { WORK_TOOL_CARD_EVENT } from '@/wire/events';
import type { WorkItem } from '@/types';

import { makeAgentFixture, type AgentFixture } from '../support/agent-fixture';
import { userInput } from '../support/loop';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

function item(id: string, title: string): WorkItem {
  return {
    id,
    title,
    status: 'pending',
    scope: 'session',
    assignee: { kind: 'self' },
    origin: { kind: 'model' },
  };
}

function calling(name: string, input: Record<string, unknown>): ModelTransport {
  let turn = 0;
  return {
    id: 'tool-card',
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      const current = turn;
      turn += 1;
      yield { type: 'message_start', messageId: `m${String(current)}` };
      if (current === 0) {
        yield { type: 'tool_call_start', callId: 'c1', name };
        yield { type: 'tool_call_input_delta', callId: 'c1', partialJson: JSON.stringify(input) };
        yield { type: 'tool_call_end', callId: 'c1' };
        yield { type: 'stop', reason: 'tool_use' };
      } else {
        yield { type: 'text_delta', text: '好' };
        yield { type: 'stop', reason: 'end_turn' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

async function run(name: string, input: Record<string, unknown>) {
  fixture = await makeAgentFixture({ attempts: [] });
  const wiring = { extensions: { [WORK_CONFIG_KEY]: {} } };
  await workStoreFor(fixture.run, wiring)?.apply([
    { kind: 'create', item: item('w1', '核对三份发布说明的版本号') },
  ]);
  const agent = fixture.agent({
    transport: calling(name, input),
    systemPrompt: false,
    ...wiring,
    toolExtensions: [workToolExtension()],
    runInterceptors: [workInjectionInterceptor],
  });
  await agent.start({ input: userInput('推进') });
  const records = await fixture.records();
  const cards = records.filter(
    (event): event is Extract<SessionEvent, { type: 'extension' }> =>
      event.type === 'extension' && event.extType === WORK_TOOL_CARD_EVENT,
  );
  const live = fixture.events.filter(
    (event) => event.type === '$unknown' && event.unknownType === WORK_TOOL_CARD_EVENT,
  );
  return { records, cards, live };
}

describe('吸收卡的摘要', () => {
  const items = [item('w1', '核对版本号')];

  it('与迁移前的摘要表逐字同一套写法', () => {
    expect([
      toolCardSummaryOf('work_update', { id: 'w1', status: 'in_progress' }, items),
      toolCardSummaryOf('work_update', { id: 'w1', title: '新标题' }, items),
      toolCardSummaryOf('work_waive', { id: 'w1', constraint: 'required' }, items),
      toolCardSummaryOf('work_query', { status: 'blocked' }, items),
      toolCardSummaryOf('work_query', { id: 'w1' }, items),
    ]).toEqual(['核对版本号 → 运行中', '核对版本号', '核对版本号', '受阻', '核对版本号']);
  });

  it('需要标题却回查不到时给不出摘要（不吸收）', () => {
    expect([
      toolCardSummaryOf('work_update', { id: 'gone', status: 'done' }, items),
      toolCardSummaryOf('work_waive', { id: 'gone' }, items),
      toolCardSummaryOf('work_query', {}, items),
    ]).toEqual([undefined, undefined, undefined]);
  });
});

describe('吸收卡接在真实运行上', () => {
  it('成功完成时：封存描述符的会话事件 + 实时帧，键与吸收都指向这一次调用', async () => {
    const { cards, live } = await run('work_update', { id: 'w1', status: 'in_progress' });

    expect(cards).toHaveLength(1);
    expect(cards[0]?.modelProjection).toEqual({ version: 1, kind: 'none' });
    expect(cards[0]?.uiPresentation).toMatchObject({
      version: 1,
      kind: 'descriptor',
      descriptor: {
        title: '任务列表',
        key: 'tool:c1',
        absorbsToolCallId: 'c1',
        summary: '核对三份发布说明的版本号 → 运行中',
        initiallyExpanded: false,
      },
    });
    expect(live).toHaveLength(1);
  });

  it('回放由封存描述符还原，不需要任何在线插件', async () => {
    const { records } = await run('work_update', { id: 'w1', status: 'in_progress' });

    const replayed = replayEvents(records.map((value, index) => ({ seq: index + 1, value })));
    const frames = replayed.filter(
      (event) => event.type === '$unknown' && event.unknownType === WORK_TOOL_CARD_EVENT,
    );
    expect(frames).toHaveLength(1);
    expect(JSON.stringify(frames[0])).toContain('核对三份发布说明的版本号 → 运行中');
  });

  it('工具成功、但回查不到那一项时不发卡，原工具卡照常', async () => {
    const { records, cards, live } = await run('work_query', { id: 'missing' });

    expect(records.find((event) => event.type === 'tool.result')).toMatchObject({
      isError: false,
    });
    expect([cards.length, live.length]).toEqual([0, 0]);
  });
});
