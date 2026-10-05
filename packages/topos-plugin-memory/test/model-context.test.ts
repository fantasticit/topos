import type { AgentConfig } from '@topos/core';
import { describe, expect, it } from 'vitest';

import { memoryContextWindowTokensOf } from '@/register.js';
import { MEMORY_MODEL_CONTEXT_KEY } from '@/run-contribution.js';

function config(contextWindowTokens?: number): AgentConfig {
  return {
    extensions: {
      [MEMORY_MODEL_CONTEXT_KEY]: contextWindowTokens === undefined ? {} : { contextWindowTokens },
    },
  } as unknown as AgentConfig;
}

describe('Memory 模型窗口配置', () => {
  it('使用 owner 运行贡献投影的真实窗口', () => {
    expect(memoryContextWindowTokensOf(config(20_000), {})).toBe(20_000);
  });

  it('未知窗口保持未知，让召回器沿用 1024 的既有默认', () => {
    expect(memoryContextWindowTokensOf(config(), {})).toBeUndefined();
  });

  it('显式嵌入配置优先于通用运行事实，保留兼容调用方的覆盖语义', () => {
    expect(memoryContextWindowTokensOf(config(20_000), { contextWindowTokens: 4_000 })).toBe(4_000);
  });
});
