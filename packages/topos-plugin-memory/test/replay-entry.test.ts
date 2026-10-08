/**
 * 记忆快照的回放条目由 owner 用通用 `presented` 说话（C2-2 / G2 U5）。
 *
 * 诊断页与轨迹页从同一份描述取字：标签与轨迹标题都是「参考记忆」（design §23.9 用户裁决），
 * 说明行沿用「本轮参考了 N 条记忆」，展开区只有已采用的记忆正文。查询、标识、修订、
 * 来源与预算这些召回证据只留在审计日志，不越过观察面。
 */
import { describe, expect, it } from 'vitest';

import { validReplayEntryContent } from '@core/observability/replay-entry-validation';

import { memoryContextEvent, memoryContextReplayEntry, type MemoryContextPayload } from '@/events';

const PAYLOAD: MemoryContextPayload = {
  text: '<topos-memory-context>…</topos-memory-context>',
  query: 'private-query',
  runId: 'private-run',
  turnId: 'private-turn',
  records: [
    {
      text: '  发布前先核对迁移脚本  ',
      id: 'private-id-1',
      revision: 3,
      scope: 'workspace',
      recall: 'relevant',
      source: 'user',
      reasons: ['lexical'],
    },
    {
      text: '回复使用中文',
      id: 'private-id-2',
      revision: 1,
      scope: 'user',
      recall: 'always',
      source: 'model',
      reasons: ['always'],
    },
    {
      text: '   ',
      id: 'private-id-3',
      revision: 1,
      scope: 'user',
      recall: 'always',
      source: 'model',
      reasons: ['always'],
    },
  ],
  budget: { limitTokens: 512, usedTokens: 20, truncated: false },
  fallback: [],
};

function entryOf(payload: MemoryContextPayload) {
  return memoryContextReplayEntry(memoryContextEvent(payload));
}

describe('记忆快照的回放条目', () => {
  it('产出 presented：标签「参考记忆」、说明行计数、正文逐条只含已采用的记忆', () => {
    expect(entryOf(PAYLOAD)).toMatchObject({
      kind: 'presented',
      eventType: 'extension',
      extType: 'plugin.p_QHRvcG9zL3BsdWdpbi1tZW1vcnk.context',
      display: {
        tag: '参考记忆',
        title: '本轮参考了 3 条记忆',
        blocks: [
          { kind: 'text', text: '发布前先核对迁移脚本', format: 'prose' },
          { kind: 'text', text: '回复使用中文', format: 'prose' },
        ],
      },
    });
  });

  it('检索降级时说明行先交代降级，再给条数', () => {
    expect(entryOf({ ...PAYLOAD, fallback: ['scope-unavailable:user'] })).toMatchObject({
      display: { tag: '参考记忆', title: '记忆检索已降级，本轮参考了 3 条记忆' },
    });
  });

  it('空快照没有正文块（展开区缺席），说明行仍给出 0 条', () => {
    const entry = entryOf({ ...PAYLOAD, text: '', records: [] });

    expect(entry).toMatchObject({ display: { title: '本轮参考了 0 条记忆', blocks: [] } });
  });

  it('召回证据不越过观察面', () => {
    expect(JSON.stringify(entryOf(PAYLOAD))).not.toMatch(
      /private-|revision|scope|recall|source|reasons|budget|retrieval|topos-memory-context/u,
    );
  });

  it('通过平台对 presented 的闭合校验（含标签与说明的长度上限）', () => {
    const entry = entryOf(PAYLOAD);

    expect(validReplayEntryContent(entry)).toEqual(entry);
    expect(
      validReplayEntryContent(entryOf({ ...PAYLOAD, fallback: ['semantic-unavailable'] })),
    ).toBeDefined();
  });
});
