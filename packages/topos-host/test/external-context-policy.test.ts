import { expect, it } from 'vitest';
import { ToposHost } from '@/host.js';
import { handleExternalAgent } from '@/external-agent-rpc.js';
import { tempHome, disposeTestHost } from '@test/support.js';

it('自动续接策略通过宿主持久化，非法或缺失参数不改变已有策略', async () => {
  const home = await tempHome();
  const host = new ToposHost({ home, homedir: home });
  const policy = { enabled: false, warnRatio: 0.6, rotateRatio: 0.8, maxTurns: 8 };
  try {
    await handleExternalAgent(host, 'external-agent.context-policy', { policy });
    expect(await handleExternalAgent(host, 'external-agent.list', {})).toMatchObject({
      continuation: policy,
    });
    await handleExternalAgent(host, 'external-agent.incremental-context', { enabled: false });
    expect(await handleExternalAgent(host, 'external-agent.list', {})).toMatchObject({
      incrementalContext: false,
    });
    await expect(
      handleExternalAgent(host, 'external-agent.incremental-context', {}),
    ).rejects.toThrow();
    await expect(handleExternalAgent(host, 'external-agent.context-policy', {})).rejects.toThrow();
    await expect(
      handleExternalAgent(host, 'external-agent.context-policy', {
        policy: { ...policy, rotateRatio: 0.5 },
      }),
    ).rejects.toThrow();
    expect(await handleExternalAgent(host, 'external-agent.list', {})).toMatchObject({
      continuation: policy,
    });
  } finally {
    await host.closeExternalAgents();
    await disposeTestHost(host, home);
  }
});
