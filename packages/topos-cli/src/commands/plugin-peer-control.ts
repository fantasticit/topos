/**
 * 插件间 control 调用（G3 / U10）的 CLI 目标侧执行体（硬切 C3a 接线；G3 记的已知口子）。
 *
 * 授权、选定目标代与在途账本都在平台一侧（`createPluginPeerAccess`）：未声明依赖、未声明
 * 方法、调用方或目标已换代一律在进入这里之前就被拒绝。本模块只负责**按目标贡献构造一份
 * CLI 版的平台上下文并执行**——与宿主 `plugin-call-rpc.ts` 的 `invokePeerControl` 同形。
 *
 * CLI 没有宿主那套工作区、原生揭示与 HTML 预览端口，上下文只给通用运行资源；需要用户
 * 作用域数据句柄（`dataScope: 'user'`）的 control 在这里 fail-closed，不绕过作用域校验。
 */
import type { ProcessContext } from '@topos/core';
import type {
  PluginControlContext,
  PluginControlContribution,
  PluginIdentity,
  PluginPeerAccess,
} from '@topos/plugin-node-api';
import {
  createPluginPeerAccess,
  type OwnedPluginContribution,
  type PluginContributionRegistry,
  type PluginPeerControlInvoker,
} from '@topos/plugin-runtime';

export interface CliPeerControlPlatform {
  readonly registry: PluginContributionRegistry;
  readonly runtime: ProcessContext;
  readonly userId: string;
  readonly workspaceId?: string | undefined;
  readonly environment?: Readonly<Record<string, string | undefined>> | undefined;
}

export class CliPeerControlUnavailableError extends Error {
  readonly code = 'PLUGIN_CONTROL_UNAVAILABLE';

  constructor() {
    super('此插件操作在命令行中当前不可用。请在桌面应用中执行，或更新到最新版本后重试。');
    this.name = 'CliPeerControlUnavailableError';
  }
}

function platformControlOf(
  record: OwnedPluginContribution,
  method: string,
): PluginControlContribution {
  const value = record.value as Partial<PluginControlContribution> | null | undefined;
  if (
    typeof value !== 'object' ||
    value === null ||
    value.api !== 'topos.platform-control.v1' ||
    !Array.isArray(value.methods) ||
    !value.methods.includes(method) ||
    typeof value.handle !== 'function' ||
    value.dataScope !== undefined
  ) {
    throw new CliPeerControlUnavailableError();
  }
  return value as PluginControlContribution;
}

function contextOf(
  platform: CliPeerControlPlatform,
  target: PluginIdentity,
  signal: AbortSignal,
): PluginControlContext {
  return Object.freeze({
    home: platform.runtime.home,
    runtime: platform.runtime,
    userId: platform.userId,
    ...(platform.workspaceId === undefined ? {} : { workspaceId: platform.workspaceId }),
    ...(platform.environment === undefined ? {} : { environment: platform.environment }),
    signal,
    // 目标自己再往下调时，同样按它这一代签发。
    peers: cliPeerAccess(platform, target),
  });
}

/** CLI 目标侧执行体：交给数据作用域运行时与插件命令上下文共用。 */
export function cliPeerControlInvoker(platform: CliPeerControlPlatform): PluginPeerControlInvoker {
  return async (record, method, params, signal) =>
    platformControlOf(record, method).handle(contextOf(platform, record.plugin, signal), method, {
      ...params,
    });
}

/** 按调用方确切 generation 签发的 CLI 插件间调用端口。 */
export function cliPeerAccess(
  platform: CliPeerControlPlatform,
  caller: PluginIdentity,
): PluginPeerAccess {
  return createPluginPeerAccess({
    registry: platform.registry,
    caller,
    invoke: cliPeerControlInvoker(platform),
  });
}
