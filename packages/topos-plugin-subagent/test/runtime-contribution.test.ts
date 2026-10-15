import type { AgentConfig, ExpertSource } from '@topos/core';
import { WORK_CONFIG_KEY } from '@topos/plugin-work';
import { describe, expect, it, vi } from 'vitest';

import { SUBAGENT_CONFIG_KEY, subagentConfigOf, subagentRunContribution } from '@/runtime.js';

const experts: ExpertSource = {
  list: async () => ['researcher', 'reviewer'],
  load: async () => null,
};

async function materialized() {
  return subagentRunContribution().materialize({
    workspace: { experts } as never,
    experts,
    expertPackages: [],
    model: {},
    policy: {},
    delegatedWritableRootsByMode: {
      readOnly: ['/workspace/out', '/workspace/drafts'],
      workspaceWrite: ['/workspace/out', '/workspace/drafts', '/home/person'],
    },
  });
}

describe('子代理运行贡献', () => {
  it('由 owner 原子物化专家配置、派生写根与提示词数量', async () => {
    const result = await materialized();

    expect(result.promptVars).toEqual({ expertRoster: '2 位' });
    expect(result.extensions?.[SUBAGENT_CONFIG_KEY]).toMatchObject({
      experts,
      extraWritableRootsByMode: {
        readOnly: ['/workspace/out', '/workspace/drafts'],
        workspaceWrite: ['/workspace/out', '/workspace/drafts', '/home/person'],
      },
    });
  });

  it('从 Work owner 的配置取得生命周期，并继承父运行预算与应答通道', async () => {
    const contribution = subagentRunContribution();
    const seed = await materialized();
    const input = vi.fn();
    const config = {
      extensions: {
        ...seed.extensions,
        [WORK_CONFIG_KEY]: { lifecycleId: 'process-life' },
      },
      maxTurns: 301,
      maxToolFailures: 41,
      maxRetryableFailures: 17,
    } satisfies Partial<AgentConfig>;

    const attached = await contribution.attach?.({
      run: {} as never,
      config,
      environment: {},
      input: input as never,
      events: vi.fn(),
    });
    const own = subagentConfigOf(attached?.config ?? {});

    expect(own).toMatchObject({
      experts,
      lifecycleId: 'process-life',
      maxTurns: 301,
      maxToolFailures: 41,
      maxRetryableFailures: 17,
      ask: input,
      extraWritableRootsByMode: {
        readOnly: ['/workspace/out', '/workspace/drafts'],
        workspaceWrite: ['/workspace/out', '/workspace/drafts', '/home/person'],
      },
    });
    expect(own?.newId()).not.toBe(own?.newId());
  });

  it('Work 运行配置缺席时拒绝启动，不另造一份孤立账本', async () => {
    const contribution = subagentRunContribution();
    const seed = await materialized();

    expect(() =>
      contribution.attach?.({
        run: {} as never,
        config: { extensions: seed.extensions },
        environment: {},
        input: vi.fn() as never,
        events: vi.fn(),
      }),
    ).toThrow('Work');
  });
});
