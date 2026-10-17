/**
 * 外部 Agent 在用户层数据目录下的磁盘落点：`<home>/users/<uid>/external-agent/…`。
 *
 * 目录只经平台布局的 `dataDir` 取得，不再自己拼家目录。工作树根与文件引用的交付副本都住这里。
 *
 * 已经建好的任务把工作树的**绝对路径**记在任务记录里（git 的 worktree 元数据同样是绝对路径），
 * 所以上一代放在 `<home>/external-agent/worktrees` 的工作树**原地不动**，由记录里的路径继续指向它们；
 * 只有此后新建的任务才落在新的根下。
 */
import path from 'node:path';

import type { AgentHomeLayout } from '@topos/core';

import { EXTERNAL_AGENT_DATA_DIR } from '../scope.js';

type UserLayout = Pick<AgentHomeLayout, 'user'>;

function dirOf(layout: UserLayout, userId: string): string {
  return layout.user(userId).dataDir(EXTERNAL_AGENT_DATA_DIR);
}

/** 新任务工作树 / 独立目录的根。 */
export function externalWorktreesRootOf(layout: UserLayout, userId: string): string {
  return path.join(dirOf(layout, userId), 'worktrees');
}

/** 文件引用交付副本的根。 */
export function externalInputsRootOf(layout: UserLayout, userId: string): string {
  return path.join(dirOf(layout, userId), 'inputs');
}

/** 任务事件日志的目录。 */
export function externalEventsDirOf(layout: UserLayout, userId: string): string {
  return path.join(dirOf(layout, userId), 'events');
}
