import { expect, it, vi } from 'vitest';
import type { SessionContext } from '@topos/core';
import type { ExternalTask } from '@topos/plugin-external-agent';
import { restoreExternalPresentation } from '@/external-presentation-recovery.js';

it('迁移前后同名相对路径按各轮目录恢复，不用新目录覆盖旧来源', async () => {
  const old = { project: '/project', cwd: '/project' };
  const current = { project: '/project', cwd: '/tasks/one', isolated: true };
  const task = {
    id: 'task',
    ownerSessionId: 'owner',
    workspaceId: 'workspace',
    status: 'completed',
    profile: { provider: 'claude' },
    directory: current,
    previousDirectory: old,
    turns: [{ id: 'new', directory: current }],
  } as unknown as ExternalTask;
  const files = vi.fn(async () => true);
  await restoreExternalPresentation(
    task,
    ['old', 'new'].map((instructionId) => ({
      event: {
        kind: 'provider' as const,
        at: 1,
        instructionId,
        data: { kind: 'text', text: '[产物](report.md)' },
      },
    })),
    {
      openSession: async () =>
        ({
          log: { records: async () => [], append: async () => ({ from: 0, to: 0 }) },
        }) as unknown as SessionContext,
      record: async () => {},
      files,
    },
  );
  expect(files).toHaveBeenCalledWith(expect.objectContaining({ directory: old }), 'old', [
    'report.md',
  ]);
  expect(files).toHaveBeenCalledWith(expect.objectContaining({ directory: current }), 'new', [
    'report.md',
  ]);
});
