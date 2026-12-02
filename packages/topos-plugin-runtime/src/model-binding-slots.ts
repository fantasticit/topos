import {
  OWNER_BOUND_MODEL_TOOL_API,
  type OwnerBoundModelToolExtensionContribution,
  type PluginRunContribution,
} from '@topos/plugin-node-api';

import type {
  OwnedPluginContribution,
  PluginContributionRegistry,
} from './contribution-registry.js';

function objectOf(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

export function ownerBoundModelToolContributionOf(
  value: unknown,
): OwnerBoundModelToolExtensionContribution | undefined {
  const candidate = objectOf(value);
  return candidate?.api === OWNER_BOUND_MODEL_TOOL_API &&
    typeof candidate.slot === 'string' &&
    typeof candidate.create === 'function'
    ? (candidate as unknown as OwnerBoundModelToolExtensionContribution)
    : undefined;
}

function runAuxiliaryModelSlotsOf(value: unknown): readonly string[] {
  const candidate = objectOf(value) as PluginRunContribution | undefined;
  return Array.isArray(candidate?.auxiliaryModelSlots) &&
    candidate.auxiliaryModelSlots.every((slot) => typeof slot === 'string')
    ? candidate.auxiliaryModelSlots
    : [];
}

function modelSlotKeysOf(record: OwnedPluginContribution, registry: PluginContributionRegistry) {
  return new Set(
    (registry.manifestOf(record.plugin)?.capability.modelSlots ?? []).flatMap((slot) => {
      const key = objectOf(slot)?.key;
      return typeof key === 'string' ? [key] : [];
    }),
  );
}

function samePlugin(
  left: OwnedPluginContribution['plugin'],
  right: OwnedPluginContribution['plugin'],
): boolean {
  return (
    left.id === right.id && left.version === right.version && left.generation === right.generation
  );
}

export function isActivePluginContribution(
  registry: PluginContributionRegistry,
  record: OwnedPluginContribution,
): boolean {
  return registry.activePlugins().some((plugin) => samePlugin(plugin, record.plugin));
}

export function assertOwnerBoundModelSlot(
  registry: PluginContributionRegistry,
  record: OwnedPluginContribution,
  slot: string,
): void {
  if (!modelSlotKeysOf(record, registry).has(slot)) {
    throw new Error(
      `PLUGIN_MODEL_SLOT_NOT_OWNED：插件 ${record.plugin.id} 未在自己的 manifest 声明模型槽 ${slot}。`,
    );
  }
}

function enabledPluginsOf(
  registry: PluginContributionRegistry,
  enabledPluginIds?: ReadonlySet<string>,
) {
  return registry
    .activePlugins()
    .filter((plugin) => enabledPluginIds === undefined || enabledPluginIds.has(plugin.id));
}

/** 同一模型槽只能有一个活动 owner；否则裸字符串 resolver 会把凭据交给错误插件。 */
export function assertUniqueModelSlotOwners(registry: PluginContributionRegistry): void {
  const owners = new Map<string, Set<string>>();
  for (const manifest of registry.manifests()) {
    for (const slot of manifest.capability.modelSlots ?? []) {
      const key = objectOf(slot)?.key;
      if (typeof key === 'string') {
        const slotOwners = owners.get(key) ?? new Set<string>();
        slotOwners.add(manifest.id);
        owners.set(key, slotOwners);
      }
    }
  }
  for (const [slot, slotOwners] of owners) {
    if (slotOwners.size > 1) {
      throw new Error(`PLUGIN_MODEL_SLOT_OWNER_CONFLICT：模型槽 ${slot} 同时由多个活动插件声明。`);
    }
  }
}

export interface MaterializedPluginModelBindingSlots {
  /**
   * 由活动 owner 的 owner-bound 贡献显式认领、且在它自己 manifest 里声明过的槽。
   *
   * **这是唯一的集合，没有「其余的槽」那一份。** manifest 声明了却没有贡献认领的槽
   * （加载失败、贡献改名、某个产品形态没装）不进入任何可解析面，也不在状态面上答「已绑定」：
   * fail-closed，而不是缺省放行进共享口袋。
   */
  readonly ownerBound: ReadonlySet<string>;
}

/** 将活动 owner 的模型槽认领投影出来；不识别任何官方包名。 */
export function materializePluginModelBindingSlots(
  registry: PluginContributionRegistry | undefined,
  enabledPluginIds?: ReadonlySet<string>,
): MaterializedPluginModelBindingSlots {
  const ownerBound = new Set<string>();
  if (registry === undefined) {
    return Object.freeze({ ownerBound });
  }
  assertUniqueModelSlotOwners(registry);
  const enabled = enabledPluginsOf(registry, enabledPluginIds);
  for (const record of registry.list('tool')) {
    if (!enabled.some((plugin) => samePlugin(plugin, record.plugin))) {
      continue;
    }
    const contribution = ownerBoundModelToolContributionOf(record.value);
    if (contribution !== undefined) {
      assertOwnerBoundModelSlot(registry, record, contribution.slot);
      ownerBound.add(contribution.slot);
    }
  }
  for (const record of registry.list('control')) {
    if (!enabled.some((plugin) => samePlugin(plugin, record.plugin))) {
      continue;
    }
    const slots = objectOf(record.value)?.modelSlots;
    if (!Array.isArray(slots)) {
      continue;
    }
    for (const slot of slots) {
      if (typeof slot !== 'string') {
        throw new Error('PLUGIN_MODEL_SLOT_INVALID');
      }
      assertOwnerBoundModelSlot(registry, record, slot);
      ownerBound.add(slot);
    }
  }
  // 运行贡献与会话上下文贡献同一判据：贡献自报 `auxiliaryModelSlots`，且槽属于本插件清单。
  for (const record of [...registry.list('run'), ...registry.list('session-context')]) {
    if (!enabled.some((plugin) => samePlugin(plugin, record.plugin))) {
      continue;
    }
    for (const slot of runAuxiliaryModelSlotsOf(record.value)) {
      assertOwnerBoundModelSlot(registry, record, slot);
      ownerBound.add(slot);
    }
  }
  return Object.freeze({ ownerBound });
}
