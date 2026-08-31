import { describe, expect, it } from 'vitest';

import type { HealthVerdict } from '@topos/core/health';

import { automationSchedulerProbeFor, automationSchedulerStatusFor } from '@/cli/scheduler.js';

const stopped = (): HealthVerdict => ({
  state: 'stopped',
  reason: 'absent',
  supervision: 'unknown',
  pid: null,
  lastScheduledEpochMs: null,
});

const running = (): HealthVerdict => ({
  state: 'running',
  reason: 'healthy',
  supervision: 'platform',
  pid: 4242,
  lastScheduledEpochMs: 1_700_000_000_000,
});

describe('CLI 调度状态适配', () => {
  it('每次调用探针都重新读取宿主健康事实', async () => {
    let current = stopped();
    const probe = automationSchedulerProbeFor(() => current);

    const before = (await probe()).state;
    current = running();
    const after = (await probe()).state;

    expect(before).not.toBe(after);
    expect(after).toBe(automationSchedulerStatusFor(() => current).state);
  });

  it('已接宿主健康服务时不会退回未装探针状态', async () => {
    const states = await Promise.all([
      automationSchedulerProbeFor(stopped)(),
      automationSchedulerProbeFor(running)(),
    ]);

    expect(states.map((one) => one.state)).not.toContain('unavailable');
  });
});
