/**
 * 记忆上下文快照是插件命名空间事件，并在写入时内联封存模型投影与展示描述（design §23.3 / G2 U5）。
 *
 * 封存的意义：owner 停用或不在场时，模型历史与诊断回放都只读日志字节就能还原——
 * 回放不再降成「能力提供的记录」，模型历史也不靠在线投影器。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { deriveMessages } from '@core/session/derive';
import { foldSessionReplay } from '@core/observability/replay';
import { isPluginEventType } from '@core/protocol/plugin-event';
import { pluginEventType, pluginKeyOf } from '@topos/plugin-node-api';

import {
  MEMORY_CONTEXT_EVENT,
  memoryContextEvent,
  memoryContextReplayEntry,
  projectMemoryContext,
  type MemoryContextPayload,
} from '@/events';

const PAYLOAD: MemoryContextPayload = {
  text: '<topos-memory-context>发布前先核对迁移脚本</topos-memory-context>',
  query: 'private-query',
  runId: 'r1',
  turnId: 'r1:0',
  records: [
    {
      text: '发布前先核对迁移脚本',
      id: 'private-id',
      revision: 1,
      scope: 'workspace',
      recall: 'relevant',
      source: 'user',
      reasons: ['lexical'],
    },
  ],
  budget: { limitTokens: 512, usedTokens: 20, truncated: false },
  fallback: [],
};

const manifest = JSON.parse(
  readFileSync(path.resolve(import.meta.dirname, '../package.json'), 'utf8'),
) as {
  readonly toposPlugin: { readonly declares: { readonly events: readonly { id: string }[] } };
};

describe('记忆上下文快照的事件类型', () => {
  it('由平台唯一出口生成，是插件命名空间事件，且 manifest 声明的就是它', () => {
    expect(MEMORY_CONTEXT_EVENT).toBe(pluginEventType('@topos/plugin-memory', 'context'));
    expect(isPluginEventType(MEMORY_CONTEXT_EVENT)).toBe(true);
    expect(manifest.toposPlugin.declares.events).toEqual([{ id: MEMORY_CONTEXT_EVENT }]);
  });
});

describe('写入时内联封存', () => {
  const event = memoryContextEvent(PAYLOAD);

  it('模型投影与在线投影器逐字节相同；展示描述与 owner 回放条目同一份', () => {
    expect(event.modelProjection).toEqual({
      version: 1,
      kind: 'operation',
      operation: projectMemoryContext(event),
    });
    const entry = memoryContextReplayEntry(event);
    expect(event.uiPresentation).toEqual({
      version: 1,
      kind: 'descriptor',
      descriptor: entry.kind === 'presented' ? entry.display : undefined,
    });
  });

  it('owner 不在场：回放由封存描述还原为 presented，owner 取事件类型里的键', () => {
    const replay = foldSessionReplay([
      { seq: 1, value: { type: 'run.model', runId: 'r1', model: 'demo' } },
      { seq: 2, value: event },
    ]);
    const entries = replay.runs.flatMap((run) => run.entries);

    expect(entries).toContainEqual(
      expect.objectContaining({
        kind: 'presented',
        extType: MEMORY_CONTEXT_EVENT,
        owner: pluginKeyOf('@topos/plugin-memory'),
        display: expect.objectContaining({ tag: '参考记忆', title: '本轮参考了 1 条记忆' }),
      }),
    );
    expect(entries.some((entry) => entry.kind === 'other')).toBe(false);
  });

  it('owner 不在场：模型历史由封存投影还原，正文只来自事件', () => {
    const history = deriveMessages('s1' as never, [{ seq: 1, value: event }], {
      audience: { runId: 'r1' },
    });
    const texts = history.messages.flatMap((message) =>
      message.content.flatMap((block) => (block.kind === 'text' ? [block.text] : [])),
    );

    expect(texts).toEqual([PAYLOAD.text]);
  });

  it('空快照封存的是清槽投影，展示描述没有正文块', () => {
    const empty = memoryContextEvent({ ...PAYLOAD, text: '', records: [] });

    expect(empty.modelProjection).toMatchObject({ operation: { kind: 'slot', content: [] } });
    expect(empty.uiPresentation).toMatchObject({ descriptor: { blocks: [] } });
  });
});
