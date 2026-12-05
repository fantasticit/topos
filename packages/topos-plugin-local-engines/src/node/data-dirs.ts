/**
 * 本插件在用户层数据目录下的磁盘落点。目录只经平台布局的 `dataDir` 取得，不自己拼家目录。
 * 文件引用的交付副本与任务事件日志都住这里。
 */
import path from 'node:path';

import type { AgentHomeLayout } from '@topos/core';

import { EXTERNAL_AGENT_DATA_DIR } from '../scope.js';

type UserLayout = Pick<AgentHomeLayout, 'user'>;

function dirOf(layout: UserLayout, userId: string): string {
  return layout.user(userId).dataDir(EXTERNAL_AGENT_DATA_DIR);
}

/** 文件引用交付副本的根。 */
export function externalInputsRootOf(layout: UserLayout, userId: string): string {
  return path.join(dirOf(layout, userId), 'inputs');
}

/** 本插件启动的 Codex 用的私有 `CODEX_HOME`（见 `codex-home.ts`）。 */
export function codexHomeOf(layout: UserLayout, userId: string): string {
  return path.join(dirOf(layout, userId), 'codex-home');
}

/** 任务事件日志的目录。 */
export function externalEventsDirOf(layout: UserLayout, userId: string): string {
  return path.join(dirOf(layout, userId), 'events');
}
