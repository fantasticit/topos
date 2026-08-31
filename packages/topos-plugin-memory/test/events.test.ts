import { describe, expect, it } from 'vitest';

import { activateKernelPluginDefinition, createKernelPluginRegistry } from '@topos/core';
import { MEMORY_BUILTIN_PLUGIN } from '@/node/builtin-plugin';
import {
  MEMORY_CONTEXT_EVENT,
  MEMORY_CONTEXT_SLOT,
  memoryContextEvent,
  projectMemoryContext,
} from '@/events';
import {
  fabricatedStrings,
  modelVisibleProjectorOf,
  registerModelVisibleEvent,
} from '@core/session/model-visible';
import type { ExtensionEvent } from '@core/session/types';

describe('记忆上下文快照的投影规则', () => {
  const context = memoryContextEvent({
    text: '本轮记忆快照',
    query: '本轮意图',
    runId: 'run-1',
    turnId: 'turn-1',
    records: [
      {
        text: '本轮记忆正文',
        id: 'memory-1',
        revision: 2,
        scope: 'workspace',
        recall: 'relevant',
        source: 'model',
        reasons: ['lexical'],
      },
    ],
    budget: { limitTokens: 1024, usedTokens: 12, truncated: false },
    fallback: [],
  });

  it('使用扩展事件信封记录精确正文与检索证据', () => {
    expect(context.extType).toBe(MEMORY_CONTEXT_EVENT);
    expect(context.payload.text).toBe('本轮记忆快照');
    expect(context.payload.records[0]?.revision).toBe(2);
    expect(memoryContextEvent(context.payload, 42).at).toBe(42);
  });

  it('投影到固定命名槽且只搬运事件正文', () => {
    expect(projectMemoryContext(context)).toEqual({
      kind: 'slot',
      slot: MEMORY_CONTEXT_SLOT,
      role: 'user',
      audience: { runId: 'run-1' },
      content: [{ kind: 'text', text: '本轮记忆快照' }],
    });
    expect(fabricatedStrings(context, projectMemoryContext(context))).toEqual([]);
  });

  it('空快照清除命名槽，不制造空消息', () => {
    const empty = memoryContextEvent({ ...context.payload, text: '', records: [] });

    expect(projectMemoryContext(empty)).toEqual({
      kind: 'slot',
      slot: MEMORY_CONTEXT_SLOT,
      role: 'user',
      audience: { runId: 'run-1' },
      content: [],
    });
  });

  it('显式激活后登记唯一记忆投影，卸载后消失', async () => {
    const registry = createKernelPluginRegistry();
    await activateKernelPluginDefinition(registry, MEMORY_BUILTIN_PLUGIN, {
      provenance: 'builtin',
    });
    expect(modelVisibleProjectorOf(MEMORY_CONTEXT_EVENT)).toBeTypeOf('function');
    registry.dispose();
    expect(modelVisibleProjectorOf(MEMORY_CONTEXT_EVENT)).toBeUndefined();
  });

  it('投影时拼接事件中不存在的正文会被机检捕获', () => {
    const key = 'topos-test.memory-fabricator';
    const off = registerModelVisibleEvent<ExtensionEvent>(key, (event) => ({
      kind: 'message',
      role: 'user',
      content: [{ kind: 'text', text: `记忆：${String(event.payload.text)}` }],
    }));
    try {
      const event: ExtensionEvent = { type: 'extension', extType: key, payload: { text: '原文' } };
      const projector = modelVisibleProjectorOf(key);

      expect(projector === undefined ? [] : fabricatedStrings(event, projector(event))).toEqual([
        '记忆：原文',
      ]);
    } finally {
      off();
    }
  });
});
