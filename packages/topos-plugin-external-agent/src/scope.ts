import { userDataDocKey } from '@topos/core';

import { requiredText } from './config.js';

export interface ExternalScope {
  readonly userId: string;
  readonly workspaceId: string;
}
/** 本插件在用户层数据目录下的目录名（文档键与磁盘目录共用同一个名字）。 */
export const EXTERNAL_AGENT_DATA_DIR = 'external-agent';
export function scopeKey(value: string): string {
  return `k-${encodeURIComponent(requiredText(value, '作用域标识'))}`;
}
/** 用户层文档键前缀：只经平台的 `userDataDocKey` 取得。 */
export function userPrefix(userId: string): string {
  return userDataDocKey(userId, EXTERNAL_AGENT_DATA_DIR);
}
/** 某个工作区的文档键前缀：挂在用户层前缀之下，工作区标识经 `scopeKey` 编码成单段。 */
export function workspacePrefix(scope: ExternalScope): string {
  return `${userPrefix(scope.userId)}/${WORKSPACE_BRANCH}/${scopeKey(scope.workspaceId)}`;
}
/** 用户层前缀之下按工作区分支的那一段名字。 */
export const WORKSPACE_BRANCH = 'by-workspace';
export function sessionCacheKey(workspaceId: string, sessionId: string): string {
  return JSON.stringify([workspaceId, sessionId]);
}
