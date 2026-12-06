/**
 * 设置页与恢复行要的那份目录：两款引擎的合成档案、各自已落盘的检查结论，以及新任务的默认权限档
 * （E9）。只读配置，不起进程。默认档另有一个写入口。
 */
import { ControlError } from '@topos/core/plugin-control';
import { SESSION_ENGINE_PERMISSIONS, type SessionEnginePermission } from '@topos/plugin-contract';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';

import { engineCheckProfiles, readExternalConfig, setDefaultPermission } from './config.js';

export const LOCAL_ENGINES_CATALOG_METHOD = 'local-engines.list';
/** 设置新任务的默认权限档：入参 `{ level }`，答复 `{ defaultPermission }`。 */
export const DEFAULT_PERMISSION_METHOD = 'local-engines.default-permission.set';

function docsOf(context: PluginControlContext) {
  if (context.runtime === undefined) {
    throw new ControlError(
      'PLUGIN_RUNTIME_UNAVAILABLE',
      '当前宿主没有提供插件配置存储，无法检查 Agent 运行时配置。',
    );
  }
  return context.runtime.docs;
}

async function handleCatalog(context: PluginControlContext) {
  const config = await readExternalConfig(docsOf(context));
  return {
    profiles: engineCheckProfiles(),
    checks: config.checks,
    ...(config.defaultPermission === undefined
      ? {}
      : { defaultPermission: config.defaultPermission }),
  };
}

async function handleDefaultPermission(
  context: PluginControlContext,
  _method: string,
  params: unknown,
) {
  const level = (params as { level?: unknown } | null)?.level;
  if (!(SESSION_ENGINE_PERMISSIONS as readonly unknown[]).includes(level)) {
    throw new ControlError('INVALID_PARAMS', '权限档位无效。');
  }
  const config = await setDefaultPermission(docsOf(context), level as SessionEnginePermission);
  return { defaultPermission: config.defaultPermission };
}

export const localEnginesCatalogControl = controlContribution(
  [LOCAL_ENGINES_CATALOG_METHOD],
  handleCatalog,
);

export const defaultPermissionControl = controlContribution(
  [DEFAULT_PERMISSION_METHOD],
  handleDefaultPermission,
);
