/**
 * 遮蔽边界（tasks 5.1 / 5.2）。
 *
 * 这条规则不是洁癖：历史里出现一条没有对应 `tool_use` 的 `tool_result`，端点会直接
 * 拒绝**整个请求**——不是少一段上下文，是这一轮彻底发不出去。因此边界必须落在
 * 配对之外，而"之外"往哪边走是有讲究的，见 `boundary.ts` 的说明。
 */
import { describe, expect, it } from 'vitest';

/*
 * **引本包的入口**：`compaction.summary` 的投影规则由 `src/register.ts` 的 import
 * 副作用装上。只引下面那几个模块的话，摘要照样落盘，而"重放出来的历史"会全是空的
 * ——那正是外置之后第一个被逮到的形态。
 */
import { activateKernelPluginDefinition, createKernelPluginRegistry } from '@topos/core';
import { CONTEXT_BUILTIN_PLUGIN } from '@/builtin-plugin';

await activateKernelPluginDefinition(createKernelPluginRegistry(), CONTEXT_BUILTIN_PLUGIN, {
  provenance: 'builtin',
});

import { resolveMaskBoundary } from '@/boundary';
import { deriveMessages, type ModelHistory } from '@core/session/derive';
import type { SessionEvent } from '@core/session/types';
import type { StoredRecord } from '@core/store/types';

function recorded(events: readonly SessionEvent[]): readonly StoredRecord<SessionEvent>[] {
  return events.map((value, offset) => ({ seq: offset + 1, value }));
}

/** 历史里"没有对应调用的工具结果"。端点拒绝整个请求的那种。 */
function orphanToolResults(history: ModelHistory): string[] {
  const called = new Set<string>();
  const orphans: string[] = [];
  for (const message of history.messages) {
    for (const block of message.content) {
      if (block.kind === 'tool_use') {
        called.add(block.callId);
      }
      if (block.kind === 'tool_result' && !called.has(block.callId)) {
        orphans.push(block.callId);
      }
    }
  }
  return orphans;
}

/** 把"压缩到 seq"这件事真正投影一遍，看历史里剩下什么。 */
function afterCompaction(events: readonly SessionEvent[], throughSeq: number): ModelHistory {
  const records = [
    ...recorded(events),
    {
      seq: events.length + 1,
      value: {
        type: 'compaction.summary',
        summary: '摘要',
        replacesThroughSeq: throughSeq,
      } satisfies SessionEvent,
    },
  ];
  return deriveMessages('sess-1', records);
}

/** 一次完整的调用：助手在 3、结果在 4。 */
const PAIRED: readonly SessionEvent[] = [
  { type: 'system.prompt', text: '你是 Topos。' },
  { type: 'user.message', text: '读一下配置' },
  {
    type: 'assistant.message',
    text: '好。',
    toolCalls: [{ callId: 'c1', name: 'read_file', input: { path: 'a' } }],
  },
  { type: 'tool.result', callId: 'c1', name: 'read_file', output: 'ok' },
  { type: 'assistant.message', text: '读完了。' },
];

describe('遮蔽边界不得切断工具调用与结果的配对', () => {
  it('候选边界落在调用与结果之间时被推移，投影里不再有孤儿工具结果', () => {
    // 候选 3 = 助手那条调用；它的结果在 4，落在遮蔽范围之外 → 必被推移。
    expect(resolveMaskBoundary(recorded(PAIRED), 3)).toBe(2);

    expect(orphanToolResults(afterCompaction(PAIRED, 3))).toEqual(['c1']);
    expect(
      orphanToolResults(afterCompaction(PAIRED, resolveMaskBoundary(recorded(PAIRED), 3))),
    ).toEqual([]);
  });

  it('候选边界已经在配对之外时原样不动——推移只在必要时发生', () => {
    expect(resolveMaskBoundary(recorded(PAIRED), 4)).toBe(4);
    expect(resolveMaskBoundary(recorded(PAIRED), 2)).toBe(2);
    expect(orphanToolResults(afterCompaction(PAIRED, 4))).toEqual([]);
  });

  it('一条助手消息里多次调用：任何一个结果在范围外，整条消息都得留在范围外', () => {
    const events: readonly SessionEvent[] = [
      { type: 'user.message', text: '并行读两个文件' },
      {
        type: 'assistant.message',
        toolCalls: [
          { callId: 'c1', name: 'read_file' },
          { callId: 'c2', name: 'read_file' },
        ],
      },
      { type: 'tool.result', callId: 'c1', name: 'read_file', output: 'a' },
      { type: 'tool.result', callId: 'c2', name: 'read_file', output: 'b' },
    ];

    // 候选 3 只盖住了 c1 的结果，c2 的还在外面。
    expect(resolveMaskBoundary(recorded(events), 3)).toBe(1);
    expect(orphanToolResults(afterCompaction(events, 1))).toEqual([]);
  });

  it('结果还没写进日志的调用（正在执行中）绝不能被遮蔽——它的结果将来才落盘，落盘即成孤儿', () => {
    const events: readonly SessionEvent[] = [
      { type: 'user.message', text: '跑一下测试' },
      { type: 'assistant.message', toolCalls: [{ callId: 'c9', name: 'bash' }] },
    ];

    expect(resolveMaskBoundary(recorded(events), 2)).toBe(1);
  });

  it('嵌在中间的配对同样算数：往回退一格不够就再退', () => {
    const events: readonly SessionEvent[] = [
      { type: 'user.message', text: '一' },
      { type: 'assistant.message', toolCalls: [{ callId: 'a', name: 't' }] },
      { type: 'assistant.message', toolCalls: [{ callId: 'b', name: 't' }] },
      { type: 'tool.result', callId: 'b', name: 't', output: 'b' },
      { type: 'tool.result', callId: 'a', name: 't', output: 'a' },
    ];

    // 候选 4：b 的配对齐了，a 的结果却在 5。退到 a 之前即 1。
    expect(resolveMaskBoundary(recorded(events), 4)).toBe(1);
    expect(orphanToolResults(afterCompaction(events, 1))).toEqual([]);
  });

  it('候选越界或为负时被夹回合法区间', () => {
    expect(resolveMaskBoundary(recorded(PAIRED), 99)).toBe(5);
    expect(resolveMaskBoundary(recorded(PAIRED), 0)).toBe(0);
    expect(resolveMaskBoundary(recorded(PAIRED), -3)).toBe(0);
    expect(resolveMaskBoundary([], 5)).toBe(0);
  });
});
