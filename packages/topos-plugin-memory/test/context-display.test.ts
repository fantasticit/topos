import { describe, expect, it } from 'vitest';

import { PRESENTATION_FIELD } from '@topos/core/extension';

import {
  MEMORY_CONTEXT_DISPLAY_TYPE,
  memoryContextDisplayEvent,
  memoryContextReplayPayload,
  memoryContextShouldDisplay,
} from '@/display';

function displayOf(event: ReturnType<typeof memoryContextDisplayEvent>): Record<string, unknown> {
  return event.type === '$unknown'
    ? ((event.payload as Record<string, unknown>)[PRESENTATION_FIELD] as Record<string, unknown>)
    : {};
}

describe('记忆上下文现场卡片', () => {
  it('空快照与仅预算裁切不显示，但检索降级仍然可见', () => {
    const empty = {
      text: '',
      query: '本轮问题',
      runId: 'r1',
      turnId: 'r1:0',
      records: [],
      budget: { limitTokens: 512, usedTokens: 0, truncated: false },
      fallback: [],
    } as const;

    expect(memoryContextShouldDisplay(empty)).toBe(false);
    expect(memoryContextShouldDisplay({ ...empty, fallback: ['scope-unavailable:user'] })).toBe(
      true,
    );
    expect(
      memoryContextShouldDisplay({
        ...empty,
        budget: { ...empty.budget, truncated: true },
      }),
    ).toBe(false);
  });

  it('预算裁切不改变已载入记忆的正常呈现，检索降级仍优先显示', () => {
    const payload = {
      text: '已载入的记忆',
      query: '本轮问题',
      runId: 'r1',
      turnId: 'r1:0',
      records: [
        {
          text: '已载入的记忆',
          id: 'm1',
          revision: 1,
          scope: 'workspace',
          recall: 'relevant',
          source: 'user',
          reasons: ['lexical'],
        },
      ],
      budget: { limitTokens: 512, usedTokens: 120, truncated: false },
      fallback: [],
    } as const;
    const normal = displayOf(memoryContextDisplayEvent(payload));
    const truncated = { ...payload, budget: { ...payload.budget, truncated: true } };

    expect(displayOf(memoryContextDisplayEvent(truncated))).toEqual(normal);
    expect(
      displayOf(memoryContextDisplayEvent({ ...truncated, fallback: ['embedding-timeout'] })),
    ).toEqual(
      displayOf(memoryContextDisplayEvent({ ...payload, fallback: ['embedding-timeout'] })),
    );
  });

  it('正常召回默认收起，展开内容只交出实际采用的记忆正文', () => {
    const memoryText = '用户希望后续回答直接给出结论。';
    const event = memoryContextDisplayEvent({
      text: `<topos-memory-context>\n- [m1@3] (workspace/relevant) ${memoryText}\n</topos-memory-context>`,
      query: '本轮问题',
      runId: 'r1',
      turnId: 'r1:0',
      records: [
        {
          text: memoryText,
          id: 'm1',
          revision: 3,
          scope: 'workspace',
          recall: 'relevant',
          source: 'model',
          reasons: ['lexical', 'semantic'],
        },
      ],
      budget: { limitTokens: 512, usedTokens: 120, truncated: false },
      fallback: [],
    });

    expect(event).toMatchObject({ type: '$unknown', unknownType: MEMORY_CONTEXT_DISPLAY_TYPE });
    const display = displayOf(event);
    expect(display).toMatchObject({
      initiallyExpanded: false,
      blocks: [{ kind: 'text', format: 'prose', text: memoryText }],
    });
    expect(display).not.toHaveProperty('tag');
    expect(display).not.toHaveProperty('summary');
    expect(display).not.toHaveProperty('state');
    const visible = JSON.stringify(display);
    expect(visible).not.toContain('<topos-memory-context>');
    expect(visible).not.toContain('m1@3');
    expect(visible).not.toContain('workspace');
    expect(visible).not.toContain('embedding-timeout');
    expect(visible).not.toContain('512');
  });

  it('裁切或降级时只交出可理解的影响说明，不透出内部错误码', () => {
    const memoryText = '一条已经载入的记忆';
    const payload = {
      text: `<topos-memory-context>\n- [m1@3] (workspace/relevant) ${memoryText}\n</topos-memory-context>`,
      query: '本轮问题',
      runId: 'r1',
      turnId: 'r1:0',
      records: [
        {
          text: memoryText,
          id: 'm1',
          revision: 3,
          scope: 'workspace',
          recall: 'relevant',
          source: 'model',
          reasons: ['semantic'],
        },
      ],
      budget: { limitTokens: 512, usedTokens: 120, truncated: true },
      fallback: ['embedding-timeout'],
    } as const;

    const display = displayOf(memoryContextDisplayEvent(payload));
    const block = (display.blocks as readonly Record<string, unknown>[] | undefined)?.[0];

    expect(display).toMatchObject({ initiallyExpanded: false, tone: 'amber' });
    expect(block).toMatchObject({ kind: 'text', format: 'prose' });
    expect(block?.text).not.toBe(memoryText);
    const visible = JSON.stringify(display);
    expect(visible).not.toContain('<topos-memory-context>');
    expect(visible).not.toContain('m1@3');
    expect(visible).not.toContain('embedding-timeout');
    expect(visible).not.toContain('512');
  });

  it('仅检索降级时展示降级说明，回放载荷只保留呈现必需字段', () => {
    const payload = {
      text: '',
      query: '本轮问题',
      runId: 'r1',
      turnId: 'r1:0',
      records: [],
      budget: { limitTokens: 512, usedTokens: 0, truncated: false },
      fallback: ['scope-unavailable:user'],
    } as const;

    const display = displayOf(memoryContextDisplayEvent(payload));
    expect(display).toMatchObject({
      title: '记忆检索已降级',
      tone: 'amber',
      blocks: [{ kind: 'text', format: 'prose' }],
    });
    expect(memoryContextReplayPayload(payload)).toEqual({
      records: [],
      degraded: true,
    });
    expect(
      memoryContextReplayPayload({ ...payload, budget: { ...payload.budget, truncated: true } }),
    ).toEqual(memoryContextReplayPayload(payload));
  });

  it('空快照的呈现事件不制造空白文本块', () => {
    const payload = {
      text: '',
      query: '本轮问题',
      runId: 'r1',
      turnId: 'r1:0',
      records: [],
      budget: { limitTokens: 512, usedTokens: 0, truncated: false },
      fallback: [],
    } as const;

    expect(displayOf(memoryContextDisplayEvent(payload))).toMatchObject({
      tone: 'teal',
      blocks: [],
    });
  });
});
