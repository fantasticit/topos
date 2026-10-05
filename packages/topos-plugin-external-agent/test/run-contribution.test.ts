import type { PluginRunAttachmentContext } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import { externalAgentRunContribution } from '@/run-contribution.js';

describe('外部 Agent 运行贡献', () => {
  it('attach 使用本轮环境确保 owner runtime 就绪，附件关闭不回收 user runtime', async () => {
    const run = {} as never;
    const environment = { TOPOS_EXTERNAL_AGENT: '1' };
    const ensureRuntime = vi.fn(async () => ({ close: vi.fn() }) as never);
    const contribution = externalAgentRunContribution(ensureRuntime);

    expect(await contribution.materialize({} as never)).toEqual({});
    const attachment = await contribution.attach?.({
      run,
      environment,
      config: {},
    } as unknown as PluginRunAttachmentContext);
    await attachment?.close();

    expect(ensureRuntime).toHaveBeenCalledWith(run, environment);
    expect(attachment?.config).toEqual({});
  });
});
