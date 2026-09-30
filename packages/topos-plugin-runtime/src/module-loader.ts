import { pathToFileURL } from 'node:url';

import type { ToposPluginModule } from '@topos/plugin-node-api';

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

export async function importPluginModule(entryPath: string): Promise<unknown> {
  return import(pathToFileURL(entryPath).href);
}
