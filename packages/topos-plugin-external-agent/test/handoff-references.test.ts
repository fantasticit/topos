import { expect, it } from 'vitest';
import { handoffReferences } from '@/handoff-references.js';
import type { ExternalManager } from '@/task-manager.js';
import type { ExternalTask } from '@/task-types.js';
it('交接依赖必须在所属对话完成，文件引用固定源执行目录', async () => {
  const task = {
    ownerSessionId: 'owner',
    workspaceId: 'workspace',
    directory: { cwd: 'D:/source' },
  } as ExternalTask;
  const requested: string[][] = [];
  const manager = {
    repository: {
      async list(owner: string, workspace: string) {
        requested.push([owner, workspace]);
        return [
          { id: 'done', status: 'completed' },
          { id: 'waiting', status: 'running' },
        ];
      },
    },
  } as unknown as ExternalManager;
  const args = {
    dependencies: ['done'],
    messages: ['3:0'],
    files: [{ path: 'src/file.ts', revision: 'commit-id' }],
  };
  expect(await handoffReferences(manager, task, args)).toEqual({
    ...args,
    files: [{ path: 'src/file.ts', revision: 'commit-id', directory: 'D:/source' }],
  });
  expect(requested).toEqual([['owner', 'workspace']]);
  await expect(handoffReferences(manager, task, { dependencies: ['waiting'] })).rejects.toThrow();
  await expect(handoffReferences(manager, task, { dependencies: ['foreign'] })).rejects.toThrow();
});
