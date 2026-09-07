import { requiredText } from './config.js';

export interface ExternalScope {
  readonly userId: string;
  readonly workspaceId: string;
}
export function scopeKey(value: string): string {
  return `k-${encodeURIComponent(requiredText(value, '作用域标识'))}`;
}
export function userPrefix(userId: string): string {
  return `topos.external-agent/users/${scopeKey(userId)}`;
}
export function workspacePrefix(scope: ExternalScope): string {
  return `${userPrefix(scope.userId)}/workspaces/${scopeKey(scope.workspaceId)}`;
}
export function sessionCacheKey(workspaceId: string, sessionId: string): string {
  return JSON.stringify([workspaceId, sessionId]);
}
