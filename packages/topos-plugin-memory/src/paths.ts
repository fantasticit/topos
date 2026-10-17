/**
 * 记忆在两层作用域里的落点，**只经平台通用原语 `dataDir` 取得**。
 *
 * 目录名 `memory` 与改走 `dataDir` 之前 core 布局里那两个 Memory 专用字段
 * 逐字节同址——用户已经写在盘上的记忆不搬家（`test/paths.test.ts` 以字面量基线守着）。
 * 本插件所有入口（运行期工具、拦截器、整理器、控制面）都从这里取路径，不再各自拼。
 */
import type { UserPaths, WorkspacePaths } from '@topos/core';

/** 记忆在作用域目录下的目录名。改它等于让所有用户的已有记忆当场"消失"。 */
export const MEMORY_DATA_DIR_NAME = 'memory';

const PROPOSALS_DIRNAME = 'proposals';

/** 用户层记忆目录：`<AGENT_HOME>/users/<uid>/memory`。 */
export function userMemoryDirOf(user: Pick<UserPaths, 'dataDir'>): string {
  return user.dataDir(MEMORY_DATA_DIR_NAME);
}

/** 工作区层记忆目录：`<AGENT_HOME>/users/<uid>/workspaces/<wsid>/memory`。 */
export function workspaceMemoryDirOf(workspace: Pick<WorkspacePaths, 'dataDir'>): string {
  return workspace.dataDir(MEMORY_DATA_DIR_NAME);
}

/**
 * 候选目录。键一律以 `/` 分隔（`DocStore` 的契约），与改动前的拼法一字不差。
 */
export function memoryProposalsDirOf(workspace: Pick<WorkspacePaths, 'dataDir'>): string {
  return `${workspaceMemoryDirOf(workspace)}/${PROPOSALS_DIRNAME}`;
}

/**
 * 写锁的派生目录：`<用户层记忆目录>/.locks`。锁是可重建的派生状态，权威记忆只在仓储活动头里；
 * 放在记忆自己的 `dataDir` 之下，不再占家目录根。记忆只读 `records/` 与 `proposals/`，不枚举它。
 */
export function memoryLocksDirOf(user: Pick<UserPaths, 'dataDir'>): string {
  return `${userMemoryDirOf(user)}/.locks`;
}
