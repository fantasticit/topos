/**
 * **引擎会话执行方的权限申请端口（P3）。**
 *
 * 只发给本插件认领的模型优先会话：召唤、同伴与成员任务没有会话控制下的审批卡可出，执行方的越界
 * 请求照旧一律自动拒绝（`slices/p3-plan.md` §3）。请求方身份取引擎表（N01 / N02 显示名与清单里的
 * 品牌种子，`engines.ts`），沙箱档取任务档位——两者都不由执行方自报；插件标识由平台按端口身份盖章。
 */
import type { PluginSessionRef } from '@topos/plugin-node-api';

import { engineOfProvider, isEngineProfile } from '../../engine/engines.js';
import type { ExternalAccess, ProviderPermissionPort } from '../../ports.js';
import type { ExternalTask } from '../../task-types.js';
import type { ExternalSessionInputContext } from './context.js';

export function sandboxModeOf(
  access: ExternalAccess | undefined,
): 'read-only' | 'workspace-write' | 'danger-full-access' {
  if (access === undefined || access.level === 'full') {
    return 'danger-full-access';
  }
  return access.level;
}

export function enginePermissionPort(
  host: ExternalSessionInputContext,
  task: ExternalTask,
): ProviderPermissionPort | undefined {
  const engine = engineOfProvider(task.profile.provider);
  if (!isEngineProfile(task.profile) || engine === undefined) {
    return undefined;
  }
  const session: PluginSessionRef = { sessionId: task.sessionId, workspaceId: task.workspaceId };
  const sandboxMode = sandboxModeOf(task.access);
  const requester = { name: engine.title, product: engine.brandIcon };
  return Object.freeze({
    owned: () => host.owns(session),
    ask: (request, signal) =>
      host.askPermission(session, { ...request, sandboxMode, requester }, signal),
    question: (request, signal) => host.askQuestion(session, request, signal),
  } satisfies ProviderPermissionPort);
}
