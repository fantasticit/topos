import type { PluginRunContribution } from '@topos/plugin-node-api';

import type { PluginContributionRegistry } from './contribution-registry.js';

export interface MaterializedPluginRunPlatformNeeds {
  /** 是否有启用 owner 请求平台为派生执行体装配额外写根。 */
  readonly required: boolean;
  /** 启用 owner 声明的、安全且去重后的工作区相对落点。 */
  readonly landingDirnames: readonly string[];
}

function runContributionOf(value: unknown): PluginRunContribution | undefined {
  return typeof value === 'object' && value !== null ? (value as PluginRunContribution) : undefined;
}

function safeRelativeDirname(value: unknown, pluginId: string): string {
  if (typeof value !== 'string') {
    throw new TypeError(
      `PLUGIN_RUN_INVALID_DELEGATED_WRITABLE_ROOT：插件 ${pluginId} 的派生写根必须是字符串。`,
    );
  }
  const segments = value.split(/[\\/]/u);
  const unsafe =
    value === '' ||
    value.startsWith('/') ||
    value.startsWith('\\') ||
    /^[A-Za-z]:/u.test(value) ||
    segments.some((segment) => segment === '' || segment === '.' || segment === '..');
  if (unsafe) {
    throw new TypeError(
      `PLUGIN_RUN_INVALID_DELEGATED_WRITABLE_ROOT：插件 ${pluginId} 声明了不安全的派生写根 ${JSON.stringify(value)}。`,
    );
  }
  return segments.join('/');
}

/** 汇总最终启用 run owner 的通用平台资源需求；平台不维护插件白名单。 */
export function materializePluginRunPlatformNeeds(
  registry: PluginContributionRegistry | undefined,
  enabledPluginIds?: ReadonlySet<string>,
): MaterializedPluginRunPlatformNeeds {
  let required = false;
  const landingDirnames: string[] = [];
  for (const record of registry?.list('run') ?? []) {
    if (enabledPluginIds !== undefined && !enabledPluginIds.has(record.plugin.id)) {
      continue;
    }
    const needs = runContributionOf(record.value)?.platformNeeds;
    required ||= needs?.delegatedWritableRoots === true;
    for (const dirname of needs?.delegatedWritableRootDirnames ?? []) {
      landingDirnames.push(safeRelativeDirname(dirname, record.plugin.id));
    }
  }
  return Object.freeze({
    required,
    landingDirnames: Object.freeze([...new Set(landingDirnames)]),
  });
}

/**
 * 最终启用的 run owner 里有没有谁申请了文档渲染平台资源。
 *
 * 组合根只在答「有」时把资源放进运行上下文；平台不识别是哪个插件要它。
 */
export function pluginRunNeedsDocumentRender(
  registry: PluginContributionRegistry | undefined,
  enabledPluginIds?: ReadonlySet<string>,
): boolean {
  return (registry?.list('run') ?? []).some(
    (record) =>
      (enabledPluginIds === undefined || enabledPluginIds.has(record.plugin.id)) &&
      runContributionOf(record.value)?.platformNeeds?.documentRender === true,
  );
}
