import { CONTEXT_SEARCH_TOOL_NAME } from '@/context-search';
import { describe, expect, it } from 'vitest';

import { contextRunContribution } from '@/run-contribution.js';
import {
  ASSUMED_CONTEXT_WINDOW,
  BLOB_READ_TOOL_NAME,
  CONTEXT_CONFIG_KEY,
  CONTEXT_PROMPT_FLAG,
} from '@/index.js';

function runContext(
  contextWindowTokens: number | undefined,
  automaticModelHistoryRewrite?: boolean,
) {
  return {
    model: {
      ...(contextWindowTokens === undefined ? {} : { contextWindowTokens }),
    },
    policy: {
      ...(automaticModelHistoryRewrite === undefined ? {} : { automaticModelHistoryRewrite }),
    },
  } as never;
}

describe('Context owner 运行贡献', () => {
  it('把回读工具声明为专家可选能力', async () => {
    const materialized = await contextRunContribution().materialize(runContext(200_000, true));

    expect(materialized.optionalExpertToolNames).toEqual([
      BLOB_READ_TOOL_NAME,
      CONTEXT_SEARCH_TOOL_NAME,
    ]);
  });

  it.each([
    { policy: true, mode: 'auto' },
    { policy: false, mode: 'notify' },
    { policy: undefined, mode: 'notify' },
  ] as const)('已知窗口且历史改写策略为 $policy 时得到 $mode', async ({ policy, mode }) => {
    const contribution = contextRunContribution();

    const materialized = await contribution.materialize(runContext(200_000, policy));

    expect(materialized).toMatchObject({
      extensions: {
        [CONTEXT_CONFIG_KEY]: {
          limitTokens: 200_000,
          limitSource: 'configured',
          mode,
          lifecycleId: expect.any(String),
        },
      },
      promptFlags: { [CONTEXT_PROMPT_FLAG]: mode === 'auto' },
    });
  });

  it.each([undefined, 0, -1, 1.5, Number.NaN])(
    '窗口 %s 不可信时只按假定值提醒，即使策略允许自动改写',
    async (contextWindowTokens) => {
      const contribution = contextRunContribution();

      const materialized = await contribution.materialize(runContext(contextWindowTokens, true));

      expect(materialized).toMatchObject({
        extensions: {
          [CONTEXT_CONFIG_KEY]: {
            limitTokens: ASSUMED_CONTEXT_WINDOW,
            limitSource: 'assumed',
            mode: 'notify',
            lifecycleId: expect.any(String),
          },
        },
        promptFlags: { [CONTEXT_PROMPT_FLAG]: false },
      });
    },
  );

  it('同一 owner generation 的生命周期稳定，不同 generation 不复用', async () => {
    const first = contextRunContribution();
    const second = contextRunContribution();

    const firstRun = await first.materialize(runContext(100_000, false));
    const nextRun = await first.materialize(runContext(200_000, true));
    const otherGeneration = await second.materialize(runContext(100_000, false));
    const lifecycleIdOf = (materialized: typeof firstRun): string =>
      (materialized.extensions?.[CONTEXT_CONFIG_KEY] as { readonly lifecycleId: string })
        .lifecycleId;

    expect(lifecycleIdOf(firstRun)).toBe(lifecycleIdOf(nextRun));
    expect(lifecycleIdOf(otherGeneration)).not.toBe(lifecycleIdOf(firstRun));
  });
});
