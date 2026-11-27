import { realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { ControlError } from '@topos/core/plugin-control';
import { userDataDocKey, type PluginControlContext } from '@topos/plugin-node-api';

export const digest = (text: string | Buffer): string =>
  createHash('sha256').update(text).digest('hex');
export async function git(
  context: PluginControlContext,
  workspaceId: string,
  args: readonly string[],
): Promise<string> {
  if (context.processTasks === undefined) {
    throw new ControlError('GIT_UNAVAILABLE', '当前受控执行能力不可用，请检查 Git 执行授权。');
  }
  context.signal?.throwIfAborted();
  const scope = await context.processTasks.open({
    workspaceId,
    operationId: `git-${crypto.randomUUID()}`,
  });
  const output: Buffer[] = [];
  const errors: Buffer[] = [];
  let bytes = 0;
  let exceeded = false;
  try {
    const collect = (chunks: Buffer[]) => (chunk: Uint8Array) => {
      bytes += chunk.byteLength;
      if (bytes > 4 * 1024 * 1024) {
        exceeded = true;
        return;
      }
      chunks.push(Buffer.from(chunk));
    };
    const child = await scope.processes.launch({
      requestId: 'repository',
      executableId: 'git',
      args: ['--no-pager', '--literal-pathspecs', ...args],
      inheritEnvKeys: ['PATH', 'LANG'],
      cwdKind: 'workspace',
      cwdReference: scope.processes.workspaceCwd,
      network: false,
      gui: false,
      signals: ['terminate'],
      readyDeadlineMs: 5000,
      health: 'process',
      restart: { maxAttempts: 0, windowMs: 60000 },
      stdout: collect(output),
      stderr: collect(errors),
    });
    const abort = () => {
      void child.stop();
    };
    context.signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, 120000);
    try {
      const result = await child.exited;
      context.signal?.throwIfAborted();
      if (exceeded) {
        throw new ControlError('OUTPUT_LIMIT', '仓库内容超过审查上限，请缩小改动后重试。');
      }
      if (result.code !== 0) {
        throw new ControlError(
          'GIT_FAILED',
          '仓库操作未完成，请检查本机仓库、钩子与签名配置后重试。',
        );
      }
      return Buffer.concat(output).toString('utf8');
    } finally {
      clearTimeout(timer);
      context.signal?.removeEventListener('abort', abort);
    }
  } finally {
    await scope.close();
  }
}
export async function repositoryRoot(
  context: PluginControlContext,
  workspaceId: string,
): Promise<string> {
  const root = await context.workspace?.rootOf(workspaceId);
  if (root === undefined) {
    throw new ControlError('WORKSPACE_UNAVAILABLE', '工作区不可访问，请重新选择工作区。');
  }
  const canonical = await realpath(root);
  const gitRoot = (await git(context, workspaceId, ['rev-parse', '--show-toplevel'])).trim();
  if ((await realpath(gitRoot)) !== canonical) {
    throw new ControlError('REPOSITORY_ROOT_REQUIRED', '请选择仓库根目录后重试。');
  }
  return canonical;
}
export async function exclusiveRepository<T>(
  context: PluginControlContext,
  workspaceId: string,
  task: () => Promise<T>,
): Promise<T> {
  const root = await repositoryRoot(context, workspaceId);
  const lock = context.runtime?.docs.runExclusive;
  if (lock === undefined || context.userId === undefined) {
    throw new ControlError('LOCK_UNAVAILABLE', '仓库写入锁不可用，请检查存储配置。');
  }
  return lock(
    userDataDocKey(context.userId, 'development-workbench', `locks/${digest(root)}.json`),
    task,
  );
}
