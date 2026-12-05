import type {
  PluginIdentity,
  PluginSessionControl,
  PluginSessionPresenter,
} from '@topos/plugin-node-api';

import type { PluginContributionRegistry } from './contribution-registry.js';
import { createPluginPeerAccess, type PluginPeerControlInvoker } from './plugin-peer-access.js';

export interface PluginDataScopeRuntimeOptions {
  /** 插件间调用（U10）的目标侧执行体；给了它，生命周期上下文才带按本代签发的 `peers`。 */
  readonly peerInvoker?: PluginPeerControlInvoker | undefined;
  /**
   * 会话呈现（U18）的宿主执行体：按插件身份给出落盘与推送端口。给了它，生命周期上下文
   * 才带按本代签发的 `presentation`；身份由平台按贡献记录填写，插件无从自报。
   */
  readonly sessionPresenter?: ((plugin: PluginIdentity) => PluginSessionPresenter) | undefined;
  /**
   * 会话控制（U19）的宿主执行体：按插件身份给出相位、提问、停止与队列端口。给了它，
   * 生命周期上下文才带按本代签发的 `sessionControl`；身份由平台按贡献记录填写。
   */
  readonly sessionControl?: ((plugin: PluginIdentity) => PluginSessionControl) | undefined;
}

/** 该代已不在运行（排空、停用或换代）后的会话控制调用。 */
export class PluginSessionControlUnavailableError extends Error {
  readonly code = 'PLUGIN_SESSION_CONTROL_UNAVAILABLE';

  constructor(pluginId: string) {
    super(`插件 ${pluginId} 的这一代已不在运行，不能再控制会话。`);
    this.name = 'PluginSessionControlUnavailableError';
  }
}

const SESSION_CONTROL_METHODS = [
  'adopt',
  'owns',
  'setPhase',
  'ask',
  'askPermission',
  'tools',
  'onStop',
  'publishQueue',
  'settled',
] as const satisfies readonly (keyof PluginSessionControl)[];

/**
 * 生命周期钩子上下文里的会话控制端口（U19）。每次调用前复验调用方这一代仍然 active：
 * 停用或换代之后，旧实例手里残留的端口不能再改相位、停住提问或接管队列。
 */
export function scopeSessionControlOf(
  registry: PluginContributionRegistry,
  factory: PluginDataScopeRuntimeOptions['sessionControl'],
  plugin: PluginIdentity,
): { readonly sessionControl?: PluginSessionControl } {
  if (factory === undefined) {
    return {};
  }
  const control = factory(plugin);
  const guarded = Object.fromEntries(
    SESSION_CONTROL_METHODS.map((method) => [
      method,
      (...args: unknown[]) => {
        if (registry.generationState(plugin) !== 'active') {
          throw new PluginSessionControlUnavailableError(plugin.id);
        }
        return (control[method] as (...values: unknown[]) => unknown)(...args);
      },
    ]),
  );
  return { sessionControl: Object.freeze(guarded) as unknown as PluginSessionControl };
}

/** 该代已不在运行（排空、停用或换代）后的呈现调用。 */
export class PluginPresentationUnavailableError extends Error {
  readonly code = 'PLUGIN_PRESENTATION_UNAVAILABLE';

  constructor(pluginId: string) {
    super(`插件 ${pluginId} 的这一代已不在运行，不能再向会话呈现内容。`);
    this.name = 'PluginPresentationUnavailableError';
  }
}

/**
 * 生命周期钩子上下文里的会话呈现端口（U18）。每次调用前复验调用方这一代仍然 active：
 * 停用或换代之后，旧实例手里残留的端口不能再往会话里写东西。
 */
export function scopePresentationOf(
  registry: PluginContributionRegistry,
  factory: PluginDataScopeRuntimeOptions['sessionPresenter'],
  plugin: PluginIdentity,
): { readonly presentation?: PluginSessionPresenter } {
  if (factory === undefined) {
    return {};
  }
  const presenter = factory(plugin);
  return {
    presentation: Object.freeze({
      async present(...args: Parameters<PluginSessionPresenter['present']>) {
        if (registry.generationState(plugin) !== 'active') {
          throw new PluginPresentationUnavailableError(plugin.id);
        }
        await presenter.present(...args);
      },
    }),
  };
}

/**
 * 生命周期钩子上下文里的插件间调用端口（G3 / U10）。组合根没接目标侧执行体时不签发；
 * 接了就按调用方确切 generation 签发，授权与在途账本与 control 上下文同一份。
 */
export function scopePeersOf(
  registry: PluginContributionRegistry,
  invoker: PluginPeerControlInvoker | undefined,
  caller: PluginIdentity,
) {
  return invoker === undefined
    ? {}
    : { peers: createPluginPeerAccess({ registry, caller, invoke: invoker }) };
}
