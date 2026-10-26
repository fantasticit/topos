import type {
  PluginIdentity,
  PluginPeerAccess,
  PluginPeerCallOptions,
} from '@topos/plugin-node-api';

import type {
  OwnedPluginContribution,
  PluginContributionRegistry,
} from './contribution-registry.js';
import { PluginInvocationError, pluginInvocationLedgerOf } from './plugin-invocation-ledger.js';

export type PluginPeerCallErrorCode = 'PLUGIN_PEER_UNDECLARED' | 'PLUGIN_PEER_UNAVAILABLE';

export class PluginPeerCallError extends Error {
  readonly code: PluginPeerCallErrorCode;
  readonly targetPluginId: string;

  constructor(
    code: PluginPeerCallErrorCode,
    targetPluginId: string,
    method: string,
    options?: { cause?: unknown },
  ) {
    super(
      code === 'PLUGIN_PEER_UNDECLARED'
        ? `未在清单中声明对插件 ${targetPluginId} 的 ${method} 调用，已拒绝。`
        : `插件 ${targetPluginId} 当前不可调用（未启用、正在停用或调用方已换代）。`,
      options,
    );
    this.name = 'PluginPeerCallError';
    this.code = code;
    this.targetPluginId = targetPluginId;
  }
}

/** 由组合根按目标贡献构造上下文并执行；平台在此之前已完成授权、选定目标代并登记账本。 */
export type PluginPeerControlInvoker = (
  target: OwnedPluginContribution,
  method: string,
  params: Readonly<Record<string, unknown>>,
  signal: AbortSignal,
  caller: PluginIdentity,
) => Promise<unknown>;

export interface PluginPeerAccessOptions {
  readonly registry: PluginContributionRegistry;
  /** 签发端口时调用方的确切 generation；换代后端口作废。 */
  readonly caller: PluginIdentity;
  readonly invoke: PluginPeerControlInvoker;
}

function sameIdentity(left: PluginIdentity, right: PluginIdentity): boolean {
  return (
    left.id === right.id && left.version === right.version && left.generation === right.generation
  );
}

function declaresDependency(
  registry: PluginContributionRegistry,
  caller: PluginIdentity,
  targetPluginId: string,
): boolean {
  const manifest = registry.manifestOf(caller);
  return (
    manifest?.capability.dependencies.some((dependency) => dependency.id === targetPluginId) ===
    true
  );
}

function targetControl(
  registry: PluginContributionRegistry,
  targetPluginId: string,
  method: string,
): OwnedPluginContribution {
  const active = registry.activePlugins().filter((plugin) => plugin.id === targetPluginId);
  const target = active.length === 1 ? active[0]! : undefined;
  if (target === undefined || registry.generationState(target) !== 'active') {
    throw new PluginPeerCallError('PLUGIN_PEER_UNAVAILABLE', targetPluginId, method);
  }
  if (registry.manifestOf(target)?.declares.controls.includes(method) !== true) {
    throw new PluginPeerCallError('PLUGIN_PEER_UNDECLARED', targetPluginId, method);
  }
  const records = registry
    .list('control')
    .filter((record) => record.id === method && sameIdentity(record.plugin, target));
  if (records.length !== 1) {
    throw new PluginPeerCallError('PLUGIN_PEER_UNAVAILABLE', targetPluginId, method);
  }
  return records[0]!;
}

function combinedSignal(platform: AbortSignal, caller: AbortSignal | undefined): AbortSignal {
  return caller === undefined ? platform : AbortSignal.any([platform, caller]);
}

/**
 * 签发绑定调用方 generation 的插件间调用端口。授权全部来自清单声明，未声明一律拒绝；
 * 调用经目标侧在途账本，目标排空时中止并改报结果未知。
 */
export function createPluginPeerAccess(options: PluginPeerAccessOptions): PluginPeerAccess {
  const { registry, invoke } = options;
  const caller = Object.freeze({ ...options.caller });
  return Object.freeze({
    async call<T = unknown>(
      targetPluginId: string,
      method: string,
      params: Readonly<Record<string, unknown>> = {},
      callOptions: PluginPeerCallOptions = {},
    ): Promise<T> {
      if (registry.generationState(caller) !== 'active') {
        throw new PluginPeerCallError('PLUGIN_PEER_UNAVAILABLE', targetPluginId, method);
      }
      if (!declaresDependency(registry, caller, targetPluginId)) {
        throw new PluginPeerCallError('PLUGIN_PEER_UNDECLARED', targetPluginId, method);
      }
      const record = targetControl(registry, targetPluginId, method);
      try {
        return (await pluginInvocationLedgerOf(registry).invoke(record, (signal) =>
          invoke(record, method, params, combinedSignal(signal, callOptions.signal), caller),
        )) as T;
      } catch (error) {
        if (error instanceof PluginInvocationError && error.code === 'PLUGIN_CONTROL_UNAVAILABLE') {
          throw new PluginPeerCallError('PLUGIN_PEER_UNAVAILABLE', targetPluginId, method, {
            cause: error,
          });
        }
        throw error;
      }
    },
  });
}
