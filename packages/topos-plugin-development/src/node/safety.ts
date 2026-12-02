import { randomUUID } from 'node:crypto';
import { ControlError, requiredString } from '@topos/core/plugin-control';
import { scopedDocuments, type PluginControlContext } from '@topos/plugin-node-api';
import { git } from './git-runner.js';
import { fresh, repositoryStatus } from './repository.js';
interface Savepoint {
  workspaceId: string;
  oid: string;
  excluded: readonly string[];
}
export async function safety(
  context: PluginControlContext,
  method: string,
  workspaceId: string,
  params: Record<string, unknown>,
) {
  const store = scopedDocuments<Savepoint>(context, 'development-workbench');
  if (method === 'savepoint.create') {
    const current = await repositoryStatus(context, workspaceId);
    const oid = (await git(context, workspaceId, ['stash', 'create'])).trim() || current.head;
    const id = randomUUID();
    await git(context, workspaceId, ['update-ref', `refs/topos-savepoints/${id}`, oid]);
    await store.write(id, 0, { workspaceId, oid, excluded: current.untracked });
    return { id, oid, excluded: current.untracked };
  }
  const id = requiredString(params, 'id');
  const record = await store.read(id);
  if (record === null || record.value.workspaceId !== workspaceId) {
    throw new ControlError('NOT_FOUND', '安全点不可访问，请重新选择。');
  }
  if (method === 'savepoint.preview') {
    const current = await repositoryStatus(context, workspaceId);
    return {
      id,
      revision: current.revision,
      excluded: record.value.excluded,
      diff: await git(context, workspaceId, [
        'diff',
        '--binary',
        '--no-ext-diff',
        record.value.oid,
        '--',
      ]),
    };
  }
  if (params.confirmed !== true) {
    throw new ControlError('CONFIRMATION_REQUIRED', '恢复文件需要先预览并明确确认。');
  }
  await fresh(context, workspaceId, params);
  // 只恢复工作文件；用户暂存区由审查面独立管理。
  await git(context, workspaceId, [
    'restore',
    '--source',
    record.value.oid,
    '--worktree',
    '--',
    '.',
  ]);
  return { id, restored: true, excluded: record.value.excluded };
}
