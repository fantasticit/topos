/**
 * 限流闸的接线：**父代理、子代理、团队成员共用同一份额度**。
 *
 * 这是整条机制里唯一真正要紧的性质。每个 `createAgent` 都会造一个自己的
 * `ModelClient`（`composition/agent.ts` 的 `modelClientOf`），子代理与成员各自
 * 又是一次 `createAgent`——因此"闸"如果是按配置里的数字各造一个，四个子代理就把
 * 15/min 变成 4 × 15/min，限了等于没限。共享靠的是**同一个实例**顺着
 * `childAgentConfig` / `memberAgentConfig` 的 `...base` 展开传下去。
 */
import { afterEach, describe, expect, it } from 'vitest';

import type { AgentConfig } from '@core/composition/agent';
import { memberAgentConfig } from '@/member';
import { childAgentConfig, createChildSessionStarter } from '@topos/plugin-subagent';
import type { ResolvedExpert } from '@core/expert/types';
import { createModelRateLimiter } from '@core/model/rate-limit';
import type { ModelStreamChunk, ModelTransport } from '@core/model/types';
import type { SubagentSpec } from '@topos/plugin-subagent';
import { TEAM_CONFIG_KEY } from '@/runtime';
import type { TeamMember } from '@/types';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const USAGE = { inputTokens: 10, outputTokens: 4, cacheReadTokens: 0, cacheWriteTokens: 0 };
const WINDOW_MS = 1000;

const EXPERT: ResolvedExpert = {
  name: 'scout',
  description: '只读调研',
  toolNames: ['Read'],
  promptSections: [],
  tier: 'fast',
  mode: 'read-only',
};

interface FakeClock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

function fakeClock(): FakeClock {
  let current = 0;
  return {
    now: () => current,
    sleep: async (ms: number) => {
      current += ms;
    },
  };
}

/** 一问一答就收场的端点：这几条用例量的是等待，不是对话。 */
function terseTransport(): ModelTransport {
  return {
    id: 'terse',
    async *stream(): AsyncIterable<ModelStreamChunk> {
      yield { type: 'message_start', messageId: 'm-1' };
      yield { type: 'text_delta', text: '看过了。' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

function waitsFrom(records: readonly Readonly<Record<string, string | number>>[]): number[] {
  return records.map((record) => Number(record['topos.model.rate_limit_wait_ms'])).sort();
}

describe('限流闸的接线', () => {
  it('装配处把闸交给模型客户端：不交的话配置就只是个摆设', async () => {
    fixture = await makeAgentFixture({
      attempts: [
        {
          chunks: [
            { type: 'stop', reason: 'end_turn' },
            { type: 'usage', usage: USAGE },
          ],
        },
      ],
    });
    const clock = fakeClock();
    const records: Readonly<Record<string, string | number>>[] = [];
    const agent = fixture.agent({
      systemPrompt: false,
      telemetry: (fields) => records.push(fields),
      rateLimiter: createModelRateLimiter({
        limit: 1,
        windowMs: WINDOW_MS,
        now: clock.now,
        sleep: clock.sleep,
      }),
    });

    const request = { model: 'topos-test-model', messages: [] };
    await agent.model.call(request);
    await agent.model.call(request);

    expect(waitsFrom(records)).toEqual([0, WINDOW_MS]);
  });

  it('两个子代理共用父代理那一份额度，而不是各自领一份', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const clock = fakeClock();
    const records: Readonly<Record<string, string | number>>[] = [];
    const base: AgentConfig = {
      modelName: 'topos-test-model',
      deploymentMode: 'workspace-write',
      requiredEnforcement: 'full',
      transport: terseTransport(),
      systemPrompt: false,
      telemetry: (fields) => records.push(fields),
      retry: { baseDelayMs: 0, sleep: async () => {} },
      rateLimiter: createModelRateLimiter({
        limit: 1,
        windowMs: WINDOW_MS,
        now: clock.now,
        sleep: clock.sleep,
      }),
    };
    const start = createChildSessionStarter(fixture.run, base);
    const spec = (id: string): SubagentSpec => ({
      id,
      expert: EXPERT.name,
      mode: 'one-shot',
      task: '去看看超时是多少',
    });

    await Promise.all([start(spec('a'), EXPERT).done, start(spec('b'), EXPERT).done]);

    /*
     * 各领一份的话两个都是 0——那正是"派 4 个子代理必然超 15/min"的形状。
     * 共享的形态是：一个直接过闸，另一个等满一个窗口。
     */
    expect(waitsFrom(records)).toEqual([0, WINDOW_MS]);
  });

  it('子代理与成员的配置带下去的是同一个闸对象，不是长得一样的第二份', () => {
    const limiter = createModelRateLimiter({ limit: 15 });
    const base = {
      modelName: 'topos-test-model',
      deploymentMode: 'workspace-write' as const,
      requiredEnforcement: 'full' as const,
      rateLimiter: limiter,
      extensions: {
        [TEAM_CONFIG_KEY]: {
          config: { name: '小队', charter: '', members: [] },
          actor: { team: '小队', role: 'leader' as const },
        },
      },
    } as unknown as AgentConfig;
    const member: TeamMember = { name: '核查', expert: 'scout' };

    expect(childAgentConfig(base, EXPERT).rateLimiter).toBe(limiter);
    expect(memberAgentConfig(base, member, EXPERT, {} as never).rateLimiter).toBe(limiter);
  });
});
