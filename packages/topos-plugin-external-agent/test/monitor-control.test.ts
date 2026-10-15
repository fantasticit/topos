import type { PluginControlContext, PluginDataScopeHandle } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import { createExternalMonitorControl } from '@/monitor-control.js';
import type { MonitorSnapshot } from '@/monitor.js';

function scope(active = true): PluginDataScopeHandle {
  return {
    assertActive() {
      if (!active) {
        throw new Error('closed');
      }
      return { plugin: { id: '@topos/plugin-external-agent', version: '0.0.1', generation: 2 } };
    },
  } as PluginDataScopeHandle;
}

describe('外部 Agent 监控控制面', () => {
  it('只经 owner runtime 读取选定工作区快照', async () => {
    const readMonitor = vi.fn(async () => ({
      epoch: 'epoch-a',
      version: 3,
      reset: true,
      items: [],
      total: 0,
    }));
    const runtime = { ready: Promise.resolve(), readMonitor };
    const control = createExternalMonitorControl(() => runtime);

    await expect(
      control.handle(
        { userScope: scope(), workspaceId: 'workspace-a' } as PluginControlContext,
        'external-agent.monitor',
        { after: 2, epoch: 'epoch-a', limit: 20 },
      ),
    ).resolves.toMatchObject({ epoch: 'epoch-a', version: 3 });
    expect(readMonitor).toHaveBeenCalledWith('workspace-a', {
      after: 2,
      epoch: 'epoch-a',
      limit: 20,
    });
  });

  it('await 后拒绝已经换代的 runtime', async () => {
    let finish!: () => void;
    const runtime = {
      ready: Promise.resolve(),
      readMonitor: vi.fn(
        () =>
          new Promise<MonitorSnapshot>((resolve) => {
            finish = () =>
              resolve({ epoch: 'epoch-a', version: 1, reset: true, items: [], total: 0 });
          }),
      ),
    };
    let current: typeof runtime | undefined = runtime;
    const control = createExternalMonitorControl(() => current);
    const pending = control.handle(
      { userScope: scope(), workspaceId: 'workspace-a' } as PluginControlContext,
      'external-agent.monitor',
      {},
    );
    await vi.waitFor(() => expect(runtime.readMonitor).toHaveBeenCalled());
    current = undefined;
    finish();

    await expect(pending).rejects.toThrow('换代');
  });
});
