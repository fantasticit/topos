import type { ProcessContext, SecurityAuditEvent, WorkspaceContext } from '@topos/core';

import type { DuplexProcess, ProcessLaunch } from './process-supervisor.js';

/**
 * **用户作用域的宿主资源（通用平台能力）。**
 *
 * 同信任级 Node 插件要在用户作用域里起一个长生命周期的运行时（跨轮次、跨重启恢复的后台
 * 工作）时，从这里取组合根已经拥有的那几样：存储与布局、这一进程的生命周期标识、工作区、
 * 新建普通会话与安全审计出口。端口不认识任何插件，也不交出组合根的关闭权；插件自己在
 * 用户作用域关闭时收回它起的东西。
 *
 * 组合根不提供时缺省（例如命令行按轮次装配），插件必须明确降级。
 */
export interface PluginUserRuntime {
  /** 持久化的目录展示事实变化后，使已连接客户端重新读取公开清单。 */
  readonly invalidateCatalog?: (() => void) | undefined;
  readonly runtime: ProcessContext;
  readonly userId: string;
  /** 组合根这一进程的生命周期标识与进程号：插件据此判断盘上的在途状态归不归这一代。 */
  readonly lifecycleId: string;
  readonly pid: number;
  /** 组合根已经裁剪并固定的进程环境；插件不得回退读取全局 process.env。 */
  readonly environment: Readonly<Record<string, string | undefined>>;
  openWorkspace(workspaceId: string): Promise<WorkspaceContext>;
  /**
   * 新建一条普通会话（与界面新建同一条路：登记、进列表、通知客户端），返回会话标识。
   *
   * `prepare` 在会话进列表、通知客户端**之前**执行；它失败则整条撤回（不登记、不进列表、不通知），
   * 错误原样抛给调用方。插件要「建好就是带着自己状态的会话」时用它，不必先露出一条空白会话。
   */
  createSession(
    workspaceId: string,
    options?: { readonly prepare?: ((sessionId: string) => Promise<void>) | undefined },
  ): Promise<string>;
  /** 写一条安全审计；标识与时刻由组合根补。 */
  audit(event: Omit<SecurityAuditEvent, 'id' | 'at'>): Promise<void>;
  /**
   * 组合根注入的进程启动口（嵌入与测试替身）。缺省时插件按自己的方式起进程；给了也只有
   * 启动权，没有关闭组合根监督器的权力。
   */
  readonly launch?: ((options: ProcessLaunch) => Promise<DuplexProcess>) | undefined;
}

/**
 * 平台能力本身：`open()` 受用户作用域守卫（作用域失效后调用即拒），返回的资源归插件这一代
 * 持有——插件在自己的 `quiesce` / `close` 里仍要用它们把在途状态落盘，所以返回值不再逐次复验。
 */
export interface PluginUserRuntimeAccess {
  open(): PluginUserRuntime;
}

/** user scope 中宿主资源的通用平台能力键。 */
export const PLUGIN_USER_RUNTIME_CAPABILITY = 'user.runtime';
