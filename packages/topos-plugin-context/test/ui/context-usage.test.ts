import { expect, it, vi } from 'vitest';
import { contextUsageOf, contextUsageLoader } from '@/ui/context-usage.js';
it('用量边界拒绝负数和非有限值，只保留已知分类且分母始终有效', () => {
  for (const value of [
    null,
    undefined,
    [],
    false,
    12,
    { estimatedTokens: -1, limitTokens: Infinity, unsizedBlobs: NaN },
  ]) {
    expect(contextUsageOf(value)).toEqual({
      estimatedTokens: 0,
      limitTokens: 1,
      limitSource: 'assumed',
      unsizedBlobs: 0,
      parts: [],
    });
  }
  expect(
    contextUsageOf({
      estimatedTokens: 20,
      limitTokens: 100,
      limitSource: 'configured',
      unsizedBlobs: 2,
      parts: [
        null,
        { kind: 'unknown' },
        ...['system', 'conversation', 'tools', 'injected'].map((kind) => ({
          kind,
          estimatedTokens: 3,
        })),
      ],
    }),
  ).toEqual({
    estimatedTokens: 20,
    limitTokens: 100,
    limitSource: 'configured',
    unsizedBlobs: 2,
    parts: ['system', 'conversation', 'tools', 'injected'].map((kind) => ({
      kind,
      estimatedTokens: 3,
    })),
  });
});
it('无服务或会话不提供操作，有会话则从真实控制面读取并规范化', async () => {
  const call = vi.fn(async () => ({ estimatedTokens: 12, limitTokens: 30 }));
  expect(contextUsageLoader(undefined, 'w', 's')).toEqual({});
  expect(contextUsageLoader({ call }, 'w', null)).toEqual({});
  expect(await contextUsageLoader({ call }, 'w', 's').onLoadContextUsage!()).toMatchObject({
    estimatedTokens: 12,
    limitTokens: 30,
  });
  expect(call).toHaveBeenCalledWith('@topos/plugin-context.usage', {
    workspaceId: 'w',
    sessionId: 's',
  });
});
