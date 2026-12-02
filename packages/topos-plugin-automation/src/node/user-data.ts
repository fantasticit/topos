/**
 * 任务文档、运行记录、写锁与诊断导出在用户层的落点：`<home>/users/<uid>/automation/…`。
 *
 * 目录规则属于平台——文档键只经 `userDataDocKey`、磁盘目录只经布局的 `dataDir` 取得，
 * 不再自己拼 `users/<uid>`，更不从文档键反推磁盘路径。名字与改走原语之前逐字节相同，用户已有的任务与运行记录不搬家
 * （`test/node/user-data.test.ts` 以字面量基线守着）。两个面都落在 `users/<uid>/` 之下，
 * 因此继承 `runtime-access.ts` 的 `CRITICAL_DIRS` 里 `users/` 那一条（见 `../types.ts` 文件头）。
 */
import path from 'node:path';

import { userDataDocKey, type AgentHomeLayout, type DocKey } from '@topos/core';

import { AUTOMATION_TASK_SUFFIX } from '../types.js';

const AUTOMATION_DIRNAME = 'automation';
const TASKS_DIRNAME = 'tasks';
const RUNS_DIRNAME = 'runs';
const LOCKS_DIRNAME = 'locks';
export const DIAGNOSTICS_DIRNAME = 'diagnostics';

/** 只要「某用户的 dataDir」这一件事的布局分段。 */
export type AutomationLayout = Pick<AgentHomeLayout, 'user'>;

function automationDirOf(layout: AutomationLayout, userId: string): string {
  return layout.user(userId).dataDir(AUTOMATION_DIRNAME);
}

/** 任务文档目录（绝对路径）。 */
export function automationTaskDirOf(layout: AutomationLayout, userId: string): string {
  return path.join(automationDirOf(layout, userId), TASKS_DIRNAME);
}

/** 运行记录（`EventStore` 的根）。 */
export function automationRunsDirOf(layout: AutomationLayout, userId: string): string {
  return path.join(automationDirOf(layout, userId), RUNS_DIRNAME);
}

/** 任务文档写锁目录：可重建的派生状态。 */
export function automationLocksDirOf(layout: AutomationLayout, userId: string): string {
  return path.join(automationDirOf(layout, userId), LOCKS_DIRNAME);
}

/** 诊断信息导出目录：导出的文件是用户拿走的快照，不是权威数据。 */
export function automationDiagnosticsDirOf(layout: AutomationLayout, userId: string): string {
  return path.join(automationDirOf(layout, userId), DIAGNOSTICS_DIRNAME);
}

/** 调度健康记录。与任务目录同级。 */
export function automationSchedulerProgressPathOf(
  layout: AutomationLayout,
  userId: string,
): string {
  return path.join(automationDirOf(layout, userId), 'scheduler-health.json');
}

/** 任务文档的命名空间前缀（`DocStore.list` 的入参）。 */
export function automationTasksPrefix(userId: string): DocKey {
  return userDataDocKey(userId, AUTOMATION_DIRNAME, TASKS_DIRNAME);
}

/** 一条任务的文档键。 */
export function automationTaskKey(userId: string, taskId: string): DocKey {
  return `${automationTasksPrefix(userId)}/${taskId}${AUTOMATION_TASK_SUFFIX}`;
}
