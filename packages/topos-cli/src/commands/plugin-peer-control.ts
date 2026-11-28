import {
  createPluginNetwork,
  createPluginSecrets,
  readNetworkGrants,
} from '@topos/plugin-node-api/node';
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
  isPlatformControlContribution,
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

/**
 * 契约判据与宿主调用期共用 plugin-runtime 的 `isPlatformControlContribution`（不在这里另抄一份）；
 * CLI 只在其上追加自己的两条：目标贡献须真的声明了此方法，且不需要用户作用域数据句柄。
 */
function platformControlOf(
  record: OwnedPluginContribution,
  method: string,
): PluginControlContribution {
  const value = record.value;
  if (
    !isPlatformControlContribution(value) ||
    !value.methods.includes(method) ||
    value.dataScope !== undefined
  ) {
    throw new CliPeerControlUnavailableError();
  }
  return value;
}

function contextOf(
  platform: CliPeerControlPlatform,
  target: PluginIdentity,
  signal: AbortSignal,
  peerCaller: PluginIdentity,
): PluginControlContext {
  return Object.freeze({
    home: platform.runtime.home,
    runtime: platform.runtime,
    userId: platform.userId,
    ...(platform.workspaceId === undefined ? {} : { workspaceId: platform.workspaceId }),
    ...(platform.environment === undefined ? {} : { environment: platform.environment }),
    signal,
    network: createPluginNetwork({
      hosts: platform.registry.manifestOf(target)?.network?.hosts,
      signal,
      authorizedHosts: () => readNetworkGrants(platform.runtime.docs, platform.userId, target.id),
    }),
    secrets: createPluginSecrets(platform.userId, target.id, undefined, signal),
    peerCaller,
    // 目标自己再往下调时，同样按它这一代签发。
    peers: cliPeerAccess(platform, target),
  });
}

/** CLI 目标侧执行体：交给数据作用域运行时与插件命令上下文共用。 */
export function cliPeerControlInvoker(platform: CliPeerControlPlatform): PluginPeerControlInvoker {
  return async (record, method, params, signal, caller) =>
    platformControlOf(record, method).handle(
      contextOf(platform, record.plugin, signal, caller),
      method,
      {
        ...params,
      },
    );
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
