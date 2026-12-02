import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { DocStore } from '@topos/core';

import { parseBundledPluginCatalog } from './bundled-catalog.js';
import type { BundledContentVerification } from './bundled-structure.js';
import {
  startPluginRuntimeHost,
  type PluginRuntimeHost,
  type PluginRuntimeHostOptions,
} from './host-runtime.js';
import type { PluginInstallationMaintenance } from './plugin-mutation-recovery.js';
import { recoverPluginInstallations } from './plugin-install-recovery.js';
import { withPluginInstallationLock } from './plugin-install-store.js';

export interface FilesystemPluginRuntimeHostOptions extends Omit<
  PluginRuntimeHostOptions,
  'bundled'
> {
  readonly bundledRoot?: string;
  /** 随发行物目录的内容核对方式；缺省全量（`topos-bundled-catalog-trust`）。 */
  readonly bundledContentVerification?: BundledContentVerification;
  /** 组合根注入；发现与安装使用同一数据根的可恢复租约。 */
  readonly installationDocs?: DocStore;
  readonly installationMaintenance?: PluginInstallationMaintenance;
}

export async function startFilesystemPluginRuntimeHost(
  options: FilesystemPluginRuntimeHostOptions,
): Promise<PluginRuntimeHost> {
  if (options.localRoot === undefined || options.installationDocs === undefined) {
    return startFilesystemRuntime(options);
  }
  const { installationDocs, localRoot } = options;
  return withPluginInstallationLock(installationDocs, async () => {
    let recoveryFailed = false;
    try {
      return await startFilesystemRuntime({
        ...options,
        beforeDiscovery: async () => {
          try {
            await recoverPluginInstallations(
              localRoot,
              installationDocs,
              options.installationMaintenance,
            );
          } catch (error) {
            recoveryFailed = true;
            throw error;
          }
          await options.beforeDiscovery?.();
        },
      });
    } catch (error) {
      if (!recoveryFailed) {
        throw error;
      }
      const rest = { ...options };
      delete rest.localRoot;
      delete rest.installationDocs;
      const runtime = await startFilesystemRuntime(rest);
      return {
        ...runtime,
        diagnostics: [
          ...runtime.diagnostics,
          {
            source: 'local',
            packageRoot: localRoot,
            code: 'PLUGIN_INSTALL_RECOVERY_REQUIRED',
            reason: '本地插件安装记录或内容需要恢复，已暂停本地插件加载。请检查本地诊断后重试。',
          },
        ],
      };
    }
  });
}

async function startFilesystemRuntime(
  options: FilesystemPluginRuntimeHostOptions,
): Promise<PluginRuntimeHost> {
  const bundled =
    options.bundledRoot === undefined
      ? undefined
      : {
          root: options.bundledRoot,
          ...(options.bundledContentVerification === undefined
            ? {}
            : { contentVerification: options.bundledContentVerification }),
          catalog: parseBundledPluginCatalog(
            await readFile(path.join(options.bundledRoot, 'plugin-catalog.json'), 'utf8'),
          ),
        };
  return startPluginRuntimeHost({
    ...(options.localRoot === undefined ? {} : { localRoot: options.localRoot }),
    ...(bundled === undefined ? {} : { bundled }),
    ...(options.enabled === undefined ? {} : { enabled: options.enabled }),
    ...(options.beforeDiscovery === undefined ? {} : { beforeDiscovery: options.beforeDiscovery }),
    ...(options.beforeActivation === undefined
      ? {}
      : { beforeActivation: options.beforeActivation }),
    ...(options.onProjectionDropped === undefined
      ? {}
      : { onProjectionDropped: options.onProjectionDropped }),
    ...(options.onStartupTrace === undefined ? {} : { onStartupTrace: options.onStartupTrace }),
    ...(options.deferActivation === undefined ? {} : { deferActivation: options.deferActivation }),
  });
}
