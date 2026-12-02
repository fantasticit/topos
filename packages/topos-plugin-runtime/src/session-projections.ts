import {
  sessionEngineBindingOf,
  sessionExecutorOf,
  sessionIdentityOf,
  type PluginSessionPresentation,
} from '@topos/plugin-contract';
import type {
  PluginSessionProjectionContext,
  PluginSessionProjectionContribution,
} from '@topos/plugin-node-api';

import type { PluginContributionRegistry } from './contribution-registry.js';

function contributionOf(value: unknown): PluginSessionProjectionContribution | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  const contribution = value as Partial<PluginSessionProjectionContribution>;
  return typeof contribution.project === 'function'
    ? (contribution as PluginSessionProjectionContribution)
    : undefined;
}

/**
 * 只认一个字面量的那两格（U20）：`hidden` 只能是 `true`、`reusable` 只能是 `false`。
 * 取别的值就是提供方没弄懂这两格的语义，整份投影拒收，而不是挑能用的那几格留下。
 */
const LITERAL_FIELDS: Readonly<Record<string, unknown>> = Object.freeze({
  hidden: true,
  reusable: false,
});

function assertLiteralFields(pluginId: string, projection: Readonly<Record<string, unknown>>) {
  for (const [field, expected] of Object.entries(LITERAL_FIELDS)) {
    const value = projection[field];
    if (value !== undefined && value !== expected) {
      throw new Error(
        `INVALID_SESSION_PROJECTION：${pluginId} 的 ${field} 只能是 ${String(expected)}`,
      );
    }
  }
}

/**
 * 引擎绑定的 `owner` 只能是投影它的插件：平台按来源补上并覆盖插件自报的值，
 * 结构无效即整份拒收。
 */
function withEngineOwner(
  pluginId: string,
  projection: PluginSessionPresentation,
): PluginSessionPresentation {
  if (projection.engineBinding === undefined) {
    return projection;
  }
  const engineBinding = sessionEngineBindingOf({ ...projection.engineBinding, owner: pluginId });
  if (engineBinding === undefined) {
    throw new Error('INVALID_SESSION_PROJECTION：引擎绑定无效');
  }
  return { ...projection, engineBinding };
}

/** 会话展示字段按所有权合并；同一字段的多个提供方必须显式消解，不能靠顺序覆盖。 */
export async function materializePluginSessionPresentation(
  registry: PluginContributionRegistry | undefined,
  context: PluginSessionProjectionContext,
  enabledPluginIds?: ReadonlySet<string>,
): Promise<PluginSessionPresentation | undefined> {
  const result: Record<string, unknown> = {};
  const owners = new Map<string, string>();
  for (const record of registry?.list('session-projection') ?? []) {
    if (enabledPluginIds !== undefined && !enabledPluginIds.has(record.plugin.id)) {
      continue;
    }
    const contribution = contributionOf(record.value);
    if (contribution === undefined) {
      continue;
    }
    const projection = (await contribution.project(context)) ?? {};
    assertLiteralFields(record.plugin.id, projection as Readonly<Record<string, unknown>>);
    if (projection.identity !== undefined && !sessionIdentityOf(projection.identity)) {
      throw new Error('INVALID_SESSION_PROJECTION：身份资源无效');
    }
    if (projection.executor !== undefined && !sessionExecutorOf(projection.executor)) {
      throw new Error('INVALID_SESSION_PROJECTION：执行者身份无效');
    }
    for (const [field, value] of Object.entries(withEngineOwner(record.plugin.id, projection))) {
      if (value === undefined) {
        continue;
      }
      const owner = owners.get(field);
      if (owner !== undefined) {
        throw new Error(
          `DUPLICATE_SESSION_PROJECTION：${field} 同时由 ${owner} 与 ${record.plugin.id} 提供`,
        );
      }
      owners.set(field, record.plugin.id);
      result[field] = value;
    }
  }
  return Object.keys(result).length === 0
    ? undefined
    : Object.freeze(result as unknown as PluginSessionPresentation);
}
