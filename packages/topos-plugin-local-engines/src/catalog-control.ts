/**
 * 设置页与恢复行要的那份目录：两款引擎的合成档案，加上各自已落盘的检查结论。只读配置，不起进程。
 */
import { ControlError } from '@topos/core/plugin-control';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';

import { engineCheckProfiles, readExternalConfig } from './config.js';

export const LOCAL_ENGINES_CATALOG_METHOD = 'local-engines.list';

async function handleCatalog(context: PluginControlContext) {
  if (context.runtime === undefined) {
    throw new ControlError(
      'PLUGIN_RUNTIME_UNAVAILABLE',
      '当前宿主没有提供插件配置存储，无法检查 Agent 运行时配置。',
    );
  }
  const config = await readExternalConfig(context.runtime.docs);
  return { profiles: engineCheckProfiles(), checks: config.checks };
}

export const localEnginesCatalogControl = controlContribution(
  [LOCAL_ENGINES_CATALOG_METHOD],
  handleCatalog,
);
