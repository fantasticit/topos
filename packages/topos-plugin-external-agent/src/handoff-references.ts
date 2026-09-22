import type { ExternalManager } from './task-manager.js';
import type { ExternalTask } from './task-types.js';

export interface HandoffReferences {
  readonly dependencies: readonly string[];
  readonly messages: readonly string[];
  readonly files: readonly {
    readonly path: string;
    readonly directory: string;
    readonly revision?: string;
  }[];
}

/** 依赖只接受当前对话已完成的任务；文件位置是模型声明，附宿主确定的实际执行目录。 */
export async function handoffReferences(
  manager: ExternalManager,
  task: ExternalTask,
  args: Record<string, unknown>,
  verifyDependencies = true,
): Promise<HandoffReferences> {
  const dependencies = stringList(args.dependencies, 8);
  const messages = stringList(args.messages, 32);
  if (messages.some((id) => !/^\d+:\d+$/u.test(id))) {
    throw new Error('消息引用标识无效，请先补读对话。');
  }
  if (verifyDependencies) {
    const known = await manager.repository.list(task.ownerSessionId, task.workspaceId);
    if (
      dependencies.some(
        (id) =>
          !known.some((one) => one.id === id && one.status === 'completed' && !one.deliveryBlocked),
      )
    ) {
      throw new Error('交接依赖尚未完成或不属于当前对话，请先完成依赖后重新提交。');
    }
  }
  const files = args.files === undefined ? [] : args.files;
  if (!Array.isArray(files) || files.length > 16) {
    throw new Error('文件引用最多 16 项。');
  }
  return {
    dependencies,
    messages,
    files: files.map((raw) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error('文件引用无效。');
      }
      const item = raw as Record<string, unknown>;
      if (
        typeof item.path !== 'string' ||
        !item.path ||
        item.path.length > 2048 ||
        (item.revision !== undefined &&
          (typeof item.revision !== 'string' || item.revision.length > 200))
      ) {
        throw new Error('文件位置或版本引用无效。');
      }
      return {
        path: item.path,
        directory: task.directory.cwd,
        ...(typeof item.revision === 'string' ? { revision: item.revision } : {}),
      };
    }),
  };
}
function stringList(value: unknown, limit: number): readonly string[] {
  if (value === undefined) {
    return [];
  }
  if (
    !Array.isArray(value) ||
    value.length > limit ||
    value.some((item) => typeof item !== 'string' || !item || item.length > 200)
  ) {
    throw new Error('依赖或消息引用列表无效。');
  }
  return [...new Set(value)] as string[];
}
