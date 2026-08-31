import {
  installKernelPluginProcess,
  type KernelPluginRegistrar,
  type PluginCapability,
  type PluginDisposable,
  type PluginProcessContext,
  type PluginProcessInstallation,
  type ProcessContext,
} from '@topos/core';

import { HostError } from './errors.js';
import { createPluginDiagnostics } from './plugin-diagnostics.js';

export interface HostPluginRuntimeOptions {
  readonly onProcessFailure?: (failure: {
    readonly pluginId: string;
    readonly serviceKey: string;
    readonly error: unknown;
  }) => void | Promise<void>;
  readonly capabilityEnabled?: (id: string) => boolean | Promise<boolean>;
  readonly process: ProcessContext;
  readonly adapters: Readonly<Record<string, unknown>>;
  readonly registrar: Pick<
    KernelPluginRegistrar,
    'capabilities' | 'controlMethods' | 'processLifecycles' | 'diagnostics'
  >;
}

export interface HostPluginRuntime extends ReturnType<typeof createPluginDiagnostics> {
  blockPlugins(owners: readonly string[]): void;
  revokePlugins(owners: readonly string[]): Promise<void>;
  catalog(
    group: string,
    params: Readonly<Record<string, unknown>>,
  ): Promise<readonly { owner: string; items: unknown }[]>;
  dispatchControl(method: string, params: Readonly<Record<string, unknown>>): Promise<unknown>;
  installProcesses(): Promise<PluginDisposable>;
  diagnostics(): Promise<Readonly<Record<string, unknown>>>;
  capabilities(): readonly PluginCapability[];
}

const RUNTIMES = new WeakMap<object, HostPluginRuntime>();

export function provideHostPluginRuntime(owner: object, runtime: HostPluginRuntime): () => void {
  RUNTIMES.set(owner, runtime);
  return () => {
    if (RUNTIMES.get(owner) === runtime) {
      RUNTIMES.delete(owner);
    }
  };
}

export function hostPluginRuntimeFor(owner: object): HostPluginRuntime | undefined {
  return RUNTIMES.get(owner);
}

function pluginControlError(error: unknown): HostError {
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string' &&
    'rpcCode' in error &&
    typeof error.rpcCode === 'number' &&
    error instanceof Error
  ) {
    return new HostError(error.code, error.message, { rpcCode: error.rpcCode, cause: error });
  }
  throw error;
}

/** host 只消费 core 的统一贡献面；这里没有任何官方插件 id 或领域分支。 */
export function createHostPluginRuntime(options: HostPluginRuntimeOptions): HostPluginRuntime {
  const context = Object.freeze({ process: options.process, adapters: options.adapters });
  const installations = new Set<PluginProcessInstallation>();
  const revoked = new Set<string>();
  const blockPlugins = (owners: readonly string[]): void => {
    owners.forEach((owner) => revoked.add(owner));
    installations.forEach((one) => one.blockPlugins(owners));
  };
  return Object.freeze({
    blockPlugins,
    async revokePlugins(owners: readonly string[]): Promise<void> {
      blockPlugins(owners);
      const results = await Promise.allSettled(
        [...installations].map((one) => one.revokePlugins(owners)),
      );
      const errors = results.filter((one) => one.status === 'rejected').map((one) => one.reason);
      if (errors.length) {
        throw new AggregateError(errors, '插件后台资源释放失败。');
      }
    },
    ...createPluginDiagnostics(options.registrar, context),
    async catalog(group: string, params: Readonly<Record<string, unknown>>) {
      const rows: { owner: string; items: unknown }[] = [];
      for (const owned of options.registrar.controlMethods) {
        if (owned.contribution.catalog !== group) {
          continue;
        }
        const capabilities = options.registrar.capabilities.filter(
          (one) => one.pluginId === owned.pluginId,
        );
        const enabled = await Promise.all(
          capabilities.map((one) => options.capabilityEnabled?.(one.contribution.id) ?? true),
        );
        if (enabled.some((one) => !one)) {
          continue;
        }
        // 无匹配资源仍保留信封；undefined 会被 JSON 丢弃，导致消费端拒绝整批目录。
        const items = await owned.contribution.run(context, params);
        rows.push({ owner: owned.pluginId, items: items ?? null });
      }
      return rows;
    },
    async dispatchControl(
      method: string,
      params: Readonly<Record<string, unknown>>,
    ): Promise<unknown> {
      const found = options.registrar.controlMethods.find((one) => one.method === method);
      if (found === undefined) {
        throw new HostError(
          'PLUGIN_CONTROL_METHOD_NOT_FOUND',
          `未找到插件控制方法 ${method}。请确认对应插件已启用并重新启动后台服务。`,
          { rpcCode: -32601 },
        );
      }
      const selecting = options.registrar.capabilities.filter(
        (one) =>
          one.pluginId === found.pluginId &&
          one.contribution.assetSelectionMethod === found.contribution.name,
      );
      for (const owned of selecting) {
        if ((await options.capabilityEnabled?.(owned.contribution.id)) === false) {
          throw new HostError(
            'ASSET_PROVIDER_DISABLED',
            '所选能力已停用。请先在插件设置中启用对应能力及其依赖，或清除当前选择。',
          );
        }
      }
      try {
        return await found.contribution.run(context, params);
      } catch (error: unknown) {
        throw pluginControlError(error);
      }
    },
    installProcesses: () =>
      installKernelPluginProcess(options.registrar, context, {
        onCreate: (installation) => {
          installations.add(installation);
          installation.blockPlugins([...revoked]);
        },
        ...(options.onProcessFailure ? { onFailure: options.onProcessFailure } : {}),
      }),
    diagnostics: () => collectDiagnostics(options.registrar, context),
    capabilities: () =>
      Object.freeze(options.registrar.capabilities.map((one) => one.contribution)),
  });
}

async function collectDiagnostics(
  registrar: Pick<KernelPluginRegistrar, 'diagnostics'>,
  context: PluginProcessContext,
): Promise<Readonly<Record<string, unknown>>> {
  const grouped: Record<string, Record<string, unknown>> = Object.create(null);
  await Promise.all(
    registrar.diagnostics.map(async ({ pluginId, contribution }) => {
      if (contribution.collect === undefined) {
        return;
      }
      try {
        (grouped[pluginId] ??= Object.create(null))[contribution.id] =
          await contribution.collect(context);
      } catch (error) {
        (grouped[pluginId] ??= Object.create(null))[contribution.id] = {
          error: error instanceof Error ? error.message : String(error),
        };
      }
    }),
  );
  return Object.freeze(grouped);
}
