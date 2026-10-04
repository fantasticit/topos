import { describe, expect, it, vi } from 'vitest';

import { EXTERNAL_AGENT_NAMESPACE } from '@/config.js';
import {
  createExternalAgentWorkExecutorProvider,
  externalAgentWorkExecutorProvider,
} from '@/work-executor.js';

describe('外部 Agent 工作项执行体贡献', () => {
  it('只从自身 lifecycle 取得 manager 执行体，未激活时不贡献', () => {
    const run = {} as never;
    const executor = { start: vi.fn() };
    const provider = createExternalAgentWorkExecutorProvider((current) =>
      current === run ? ({ manager: { executor } } as never) : undefined,
    );
    const configured = provider.create({ run, config: {} });
    expect(configured.executors).toEqual({ [EXTERNAL_AGENT_NAMESPACE]: executor });

    const absent = externalAgentWorkExecutorProvider.create({ run, config: {} });
    expect(absent.executors).toEqual({});
  });
});
