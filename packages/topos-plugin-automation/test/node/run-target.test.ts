import { expect, it, vi } from 'vitest';
import type { PluginSessionAccess } from '@topos/plugin-node-api';
import type { AutomationRunRecord } from '@/types.js';
import { automationRunTarget } from '@/node/run-target.js';
import { automationSessionIdOfRun } from '@/node/dispatch.js';

it('跳转只使用当次任务的工作区与真实会话，缺失、跳过和旧宿主均不制造目标', async () => {
  const run = {
    taskId: 'daily',
    windowKey: 'sched.v1:daily:1000',
    status: 'succeeded',
    at: 1001,
    task: { workspaceId: 'workspace-at-run' },
  } as AutomationRunRecord;
  const exists = vi.fn().mockResolvedValue(true);
  const sessions = { exists } as unknown as PluginSessionAccess;
  const sessionId = automationSessionIdOfRun(run.taskId, run.windowKey)!;
  expect(sessionId).toBeDefined();
  expect(await automationRunTarget(sessions, run)).toEqual({
    workspaceId: 'workspace-at-run',
    sessionId,
  });
  expect(exists).toHaveBeenCalledWith('workspace-at-run', sessionId);
  exists.mockResolvedValue(false);
  expect(await automationRunTarget(sessions, run)).toBeUndefined();
  expect(await automationRunTarget(undefined, run)).toBeUndefined();
  exists.mockClear();
  expect(await automationRunTarget(sessions, { ...run, status: 'skipped' })).toBeUndefined();
  expect(exists).not.toHaveBeenCalled();
});
