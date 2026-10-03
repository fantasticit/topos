import type { AgentConfig, AgentEventSink, InputResponder, RunContext } from '@topos/core';
import { describe, expect, it, vi } from 'vitest';

import { withCliExternalAgent } from '@/commands/external-wiring.js';

const ask = vi.fn() as unknown as InputResponder;
const emit = vi.fn() as unknown as AgentEventSink;
const run = {} as RunContext;

describe('CLI 外部 Agent 禁用短路', () => {
  it.each([
    { TOPOS_WORK: '0', TOPOS_EXTERNAL_AGENT: '1' },
    { TOPOS_WORK: '1', TOPOS_EXTERNAL_AGENT: 'off' },
  ])('任一前置能力关闭时不触碰运行上下文：%o', async (env) => {
    const base: Partial<AgentConfig> = { promptContext: { flags: { retained: true } } };

    await expect(withCliExternalAgent(run, base, env, ask, emit)).resolves.toMatchObject({
      promptContext: { flags: { retained: true, externalAgent: false } },
    });
  });
});
