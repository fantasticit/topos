/**
 * 任务文档与运行记录在用户层的落点：`<home>/users/<uid>/automation/{tasks,runs}`。
 *
 * 目录规则属于平台——这里只经平台的用户层键原语 `userDataDocKey` 取得，不再自己拼
 * `users/<uid>`。名字与改走原语之前逐字节相同，用户已有的任务与运行记录不搬家
 * （`test/node/user-data.test.ts` 以字面量基线守着）。两个面都落在 `users/<uid>/` 之下，
 * 因此继承 `runtime-access.ts` 的 `CRITICAL_DIRS` 里 `users/` 那一条（见 `../types.ts` 文件头）。
 */
import { userDataDocKey, type DocKey } from '@topos/core';

import { AUTOMATION_TASK_SUFFIX } from '../types.js';

const AUTOMATION_DIRNAME = 'automation';
const TASKS_DIRNAME = 'tasks';
const RUNS_DIRNAME = 'runs';

/** 任务文档目录相对数据根的各段。组合根用它拼绝对路径。 */
export function automationTaskDirSegments(userId: string): readonly string[] {
  return userDataDocKey(userId, AUTOMATION_DIRNAME, TASKS_DIRNAME).split('/');
}

/** 运行记录（`EventStore` 的根）相对数据根的各段。 */
export function automationRunsDirSegments(userId: string): readonly string[] {
  return userDataDocKey(userId, AUTOMATION_DIRNAME, RUNS_DIRNAME).split('/');
}

/** 任务文档的命名空间前缀（`DocStore.list` 的入参）。 */
export function automationTasksPrefix(userId: string): DocKey {
  return userDataDocKey(userId, AUTOMATION_DIRNAME, TASKS_DIRNAME);
}

/** 一条任务的文档键。 */
export function automationTaskKey(userId: string, taskId: string): DocKey {
  return `${automationTasksPrefix(userId)}/${taskId}${AUTOMATION_TASK_SUFFIX}`;
}
