import { pathToFileURL } from 'node:url';

import type {
  PluginExpertPackageMigrationContribution,
  ToposPluginMigrationModule,
  ToposPluginModule,
} from '@topos/plugin-node-api';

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

export function expertPackageMigrationModuleOf(
  value: unknown,
): PluginExpertPackageMigrationContribution {
  const raw = value as { readonly default?: unknown; readonly migrate?: unknown };
  const candidate = raw?.default ?? value;
  const migrate =
    typeof raw?.migrate === 'function'
      ? raw.migrate
      : (candidate as { readonly migrate?: unknown } | undefined)?.migrate;
  if (typeof migrate !== 'function') {
    throw new TypeError('专家包兼容入口必须导出 migrate(source, text)。');
  }
  return Object.freeze({ migrate: migrate as PluginExpertPackageMigrationContribution['migrate'] });
}

export async function importPluginModule(entryPath: string): Promise<unknown> {
  return import(pathToFileURL(entryPath).href);
}
