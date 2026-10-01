import { pathToFileURL } from 'node:url';

import type { ToposPluginMigrationModule, ToposPluginModule } from '@topos/plugin-node-api';

export function pluginModuleOf(value: unknown): ToposPluginModule {
  const raw = value as { readonly default?: unknown };
  const candidate = raw?.default ?? value;
  if (
    typeof candidate !== 'object' ||
    candidate === null ||
    typeof (candidate as { readonly activate?: unknown }).activate !== 'function'
  ) {
    throw new TypeError('插件入口必须导出带 activate() 的模块。');
  }
  return candidate as ToposPluginModule;
}

export function pluginMigrationModuleOf(value: unknown): ToposPluginMigrationModule {
  const raw = value as { readonly default?: unknown };
  const candidate = raw?.default ?? value;
  if (
    typeof candidate !== 'object' ||
    candidate === null ||
    typeof (candidate as { readonly migrate?: unknown }).migrate !== 'function'
  ) {
    throw new TypeError('插件迁移入口必须导出带 migrate() 的模块。');
  }
  return candidate as ToposPluginMigrationModule;
}

export async function importPluginModule(entryPath: string): Promise<unknown> {
  return import(pathToFileURL(entryPath).href);
}
