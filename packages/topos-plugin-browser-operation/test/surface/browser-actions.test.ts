import { expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { authorizeNavigation } from '@/surface/browser-actions.js';
it('当前任务确认后，只授权目标网站与勾选动作，再执行导航', async () => {
  const task = { workspaceId: 'w', sessionId: 't' };
  const call = vi.fn().mockResolvedValue(task);
  const callControl = vi.fn().mockResolvedValue({});
  await authorizeNavigation(
    { call, callControl } as unknown as PluginSurfaceClient,
    task,
    'http://127.0.0.1/project',
    false,
  );
  expect(callControl.mock.calls[0]).toEqual([
    'browser-operation.grant',
    {
      taskId: 't',
      origins: ['http://127.0.0.1'],
      actions: ['navigate', 'inspect'],
      expiresAt: expect.any(Number),
    },
  ]);
  expect(callControl.mock.calls[1]).toEqual([
    'browser-operation.execute',
    { taskId: 't', action: { kind: 'navigate', url: 'http://127.0.0.1/project' } },
  ]);
  callControl.mockClear();
  call.mockResolvedValue({ workspaceId: 'w', sessionId: 'other' });
  await expect(
    authorizeNavigation(
      { call, callControl } as unknown as PluginSurfaceClient,
      task,
      'http://127.0.0.1',
      true,
    ),
  ).rejects.toThrow();
  expect(callControl).not.toHaveBeenCalled();
});
