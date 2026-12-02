/**
 * **用户作用域的宿主资源：通用平台能力的宿主一半。**
 *
 * 插件要在用户作用域里起长生命周期的运行时，就从这里取宿主已经拥有的那几样（存储与布局、
 * 本进程的生命周期标识、工作区、新建会话、安全审计）。端口不认识任何插件，宿主也不消费
 * 插件在里面起的任何东西；嵌入方注入的进程监督器只交出启动权。
 */
import {
  PLUGIN_USER_RUNTIME_CAPABILITY,
  PLUGIN_USER_PROFILE_CAPABILITY,
  type PluginUserRuntime,
  type PluginUserRuntimeAccess,
} from '@topos/plugin-node-api';

import type { ToposHost } from './host.js';

function hostUserRuntime(host: ToposHost): PluginUserRuntime {
  const supervisor = host.processSupervisor;
  return Object.freeze({
    invalidateCatalog: () => host.emitCatalog(),
    runtime: host.process,
    userId: host.userId,
    lifecycleId: host.lifecycleId,
    pid: host.pid,
    environment: host.env,
    openWorkspace: (workspaceId: string) => host.workspaceOf(workspaceId),
    async createSession(
      workspaceId: string,
      options?: Parameters<PluginUserRuntime['createSession']>[1],
    ) {
      const prepare = options?.prepare;
      return (
        await host.createSession(
          undefined,
          workspaceId,
          prepare === undefined ? undefined : (session) => prepare(session.sessionId),
        )
      ).sessionId;
    },
    audit: (event: Parameters<PluginUserRuntime['audit']>[0]) =>
      host.security.noteGovernance(event),
    ...(supervisor === undefined
      ? {}
      : {
          launch: (options: Parameters<typeof supervisor.launch>[0]) => supervisor.launch(options),
        }),
  });
}

export function hostUserRuntimeAccess(host: ToposHost): PluginUserRuntimeAccess {
  return Object.freeze({ open: () => hostUserRuntime(host) });
}

export function hostUserPlatform(host: ToposHost): Readonly<Record<string, object>> {
  return Object.freeze({
    [PLUGIN_USER_RUNTIME_CAPABILITY]: hostUserRuntimeAccess(host),
    [PLUGIN_USER_PROFILE_CAPABILITY]: {
      read: async () => Object.freeze({ displayName: (await host.desktopSettings()).displayName }),
    },
  });
}
