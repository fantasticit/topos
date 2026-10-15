import type { ExpertSource, WorkspaceContext } from '@topos/core';
import type { PluginRegistrar, PluginRunContribution } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import plugin from '@/plugin.js';
import { MEMORY_MODEL_CONTEXT_KEY } from '@/run-contribution.js';
import { MEMORY_PROMPT_FLAG } from '@/runtime.js';

async function contributionOf(): Promise<PluginRunContribution> {
  let contribution: PluginRunContribution | undefined;
  const registrar = {
    register: vi.fn((kind: string, id: string, value: unknown) => {
      if (kind === 'run' && id === 'memory-model-context') {
        contribution = value as PluginRunContribution;
      }
      return { revoke: vi.fn() };
    }),
  } as unknown as PluginRegistrar;
  await plugin.activate(registrar);
  if (contribution === undefined) {
    throw new Error('Memory 未注册模型上下文运行贡献。');
  }
  return contribution;
}

const workspace = {
  process: { docs: { read: vi.fn(async () => null) } },
} as unknown as WorkspaceContext;
const experts = {} as ExpertSource;

describe('Memory 模型上下文运行贡献', () => {
  it('只投影主模型声明的真实窗口，不制造假定值', async () => {
    const contribution = await contributionOf();

    const known = await contribution.materialize({
      workspace,
      experts,
      expertPackages: [],
      model: { contextWindowTokens: 20_000 },
      policy: {},
    });
    const unknown = await contribution.materialize({
      workspace,
      experts,
      expertPackages: [],
      model: {},
      policy: {},
    });

    expect(known.extensions?.[MEMORY_MODEL_CONTEXT_KEY]).toEqual({
      contextWindowTokens: 20_000,
    });
    expect(known.promptFlags).toEqual({ [MEMORY_PROMPT_FLAG]: true });
    expect(unknown.extensions?.[MEMORY_MODEL_CONTEXT_KEY]).toEqual({});
    expect(unknown.promptFlags).toEqual({ [MEMORY_PROMPT_FLAG]: true });
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    '拒绝无效窗口 %s，继续走未知窗口预算',
    async (contextWindowTokens) => {
      const contribution = await contributionOf();
      const materialized = await contribution.materialize({
        workspace,
        experts,
        expertPackages: [],
        model: { contextWindowTokens },
        policy: {},
      });

      expect(materialized.extensions?.[MEMORY_MODEL_CONTEXT_KEY]).toEqual({});
    },
  );
});
