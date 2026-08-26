import { describe, expect, it } from 'vitest';

import { createMemoryOrganizer } from '@/organizer-model';
import type { MemoryOrganizerInput } from '@/organizer';

const INPUT: MemoryOrganizerInput = {
  userText: '以后构建都用 pnpm',
  assistantText: '已经采用 pnpm。',
  relatedMemories: [],
  source: {
    sessionId: 's1',
    runId: 'r1',
    fromSeq: 4,
    toSeq: 7,
    promptVersion: 'memory-organizer-v1',
  },
};

describe('记忆候选整理模型', () => {
  it('只接受结构化候选，并以已记录的来源覆盖模型输出', async () => {
    let prompt = '';
    const organizer = createMemoryOrganizer({
      instructions: '只返回可审核的结构化候选。',
      complete: async (input) => {
        prompt = input;
        return JSON.stringify([
          {
            operation: 'add',
            suggested: { scope: 'workspace', recall: 'always', text: '构建统一使用 pnpm' },
            reason: '用户明确给出稳定约束',
            source: { sessionId: '伪造', runId: '伪造', fromSeq: 0, toSeq: 0 },
          },
        ]);
      },
    });

    const proposals = await organizer.organize(INPUT);

    expect(proposals).toEqual([
      {
        operation: 'add',
        suggested: { scope: 'workspace', recall: 'always', text: '构建统一使用 pnpm' },
        reason: '用户明确给出稳定约束',
        source: INPUT.source,
      },
    ]);
    expect(prompt).toContain(INPUT.userText);
    expect(prompt).toContain(INPUT.source.promptVersion);
  });

  it('非 JSON、未知操作和空理由均拒绝，不产生候选', async () => {
    for (const output of [
      '不是 JSON',
      '{}',
      '[null]',
      '[{"operation":"replace","reason":"理由"}]',
      '[{"operation":"remove","target":{"id":"m1","scope":"workspace","expectedRevision":1},"reason":""}]',
      '[{"operation":"add","suggested":{"scope":"session","text":"临时内容"},"reason":"错误作用域"}]',
      '[{"operation":"add","suggested":{"scope":"workspace"},"reason":"缺正文"}]',
      '[{"operation":"update","reason":"缺目标"}]',
      '[{"operation":"update","target":null,"reason":"目标不是对象"}]',
      '[{"operation":"update","target":{"id":1,"scope":"workspace","expectedRevision":1},"reason":"目标标识无效"}]',
      '[{"operation":"update","target":{"id":"m1","scope":"session","expectedRevision":1},"reason":"目标作用域无效"}]',
      '[{"operation":"update","target":{"id":"m1","scope":"workspace","expectedRevision":0},"reason":"目标修订无效"}]',
      '[{"operation":"add","suggested":null,"reason":"建议不是对象"}]',
      '[{"operation":"add","suggested":{"scope":"workspace","recall":"sometimes","text":"内容"},"reason":"召回策略无效"}]',
      '[{"operation":"add","suggested":{"scope":"workspace","text":1},"reason":"正文无效"}]',
      '[{"operation":"add","suggested":{"scope":"workspace","text":"内容","tags":["正确",1]},"reason":"标签无效"}]',
    ]) {
      const organizer = createMemoryOrganizer({
        instructions: '只返回可审核的结构化候选。',
        complete: async () => output,
      });
      await expect(organizer.organize(INPUT)).rejects.toThrow();
    }
  });

  it('完整解析更新、删除候选以及可选建议字段', async () => {
    const organizer = createMemoryOrganizer({
      instructions: '  只返回结构化候选。  ',
      complete: async () =>
        JSON.stringify([
          {
            operation: 'update',
            target: { id: 'm1', scope: 'user', expectedRevision: 2 },
            suggested: { recall: 'relevant', text: '更新正文', tags: ['事实'] },
            reason: '用户更正了事实',
          },
          {
            operation: 'remove',
            target: { id: 'm2', scope: 'workspace', expectedRevision: 3 },
            reason: '用户撤回了内容',
          },
        ]),
    });

    await expect(organizer.organize(INPUT)).resolves.toEqual([
      {
        operation: 'update',
        target: { id: 'm1', scope: 'user', expectedRevision: 2 },
        suggested: { recall: 'relevant', text: '更新正文', tags: ['事实'] },
        reason: '用户更正了事实',
        source: INPUT.source,
      },
      {
        operation: 'remove',
        target: { id: 'm2', scope: 'workspace', expectedRevision: 3 },
        reason: '用户撤回了内容',
        source: INPUT.source,
      },
    ]);
  });
});
