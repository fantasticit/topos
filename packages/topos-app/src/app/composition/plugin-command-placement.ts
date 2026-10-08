import type { PluginCatalogRow, PluginCatalogSurface } from '@/features/capabilities/data/index.js';
import {
  rejectionReasonOf,
  type RejectedSlashCommand,
  type RejectionParty,
  type RejectionPlacement,
  type ShownRejection,
} from '@/features/capabilities/model/index.js';
import type { CapabilityRow } from '@/platform/host/contracts/capability-listings.js';

/**
 * 被拒命令按归属分好的三桶（design §23.6「归属」，**状态判据只有这一处**）：
 *
 * 1. 提供方在「可配置的插件」组有卡 → `catalog`（键是插件 id）；
 * 2. 否则提供方在「内置插件」组有卡 → `capability`（键是包名，与插件 id 同值）；
 * 3. 否则 → `orphan`，组尾一张「未归属的命令」卡。
 *
 * 没有第四档，不丢弃任何一条；同一插件两组都有卡时只进第 1 档。
 */
export interface PlacedRejections {
  readonly catalog: ReadonlyMap<string, readonly ShownRejection[]>;
  readonly capability: ReadonlyMap<string, readonly ShownRejection[]>;
  readonly orphan: readonly ShownRejection[];
}

export function settingsSurfaceOf(plugin: PluginCatalogRow): PluginCatalogSurface | null {
  return (
    plugin.surfaces.find(
      /*
       * 进诊断区与进设置弹窗一格的界面都不在插件页再出一张「打开设置」：同一份界面同一时刻
       * 只有一个入口（design §23.11）。
       */
      (surface) =>
        surface.slot === 'settings' &&
        (surface.settingsPlacement === undefined || surface.settingsPlacement === 'plugin'),
    ) ?? null
  );
}

/** 「可配置的插件」一组画哪几张卡：能力表不认识的，或者带设置页面的。 */
export function configurableCatalogPlugins(
  catalog: readonly PluginCatalogRow[],
  knownPackageNames: readonly string[],
): readonly PluginCatalogRow[] {
  const known = new Set(knownPackageNames);
  return catalog.filter((plugin) => !known.has(plugin.id) || settingsSurfaceOf(plugin) !== null);
}

function partiesOf(input: {
  readonly catalog: readonly PluginCatalogRow[];
  readonly capabilities: readonly CapabilityRow[];
  readonly canToggle: boolean;
}): (pluginId: string) => RejectionParty {
  return (pluginId) => {
    const capability = input.capabilities.find((row) => row.packageName === pluginId);
    const title =
      input.catalog.find((row) => row.id === pluginId)?.capability.title ?? capability?.title;
    const canDisable =
      input.canToggle &&
      capability !== undefined &&
      capability.pinned === undefined &&
      capability.lockedBy === undefined &&
      capability.blockedBy === undefined;
    return { title: title === '' ? undefined : title, canDisable };
  };
}

function pushInto(
  buckets: Map<string, ShownRejection[]>,
  key: string,
  shown: ShownRejection,
): void {
  buckets.set(key, [...(buckets.get(key) ?? []), shown]);
}

function placementOf(
  pluginId: string,
  configurable: ReadonlySet<string>,
  withCapability: ReadonlySet<string>,
): RejectionPlacement {
  if (configurable.has(pluginId)) {
    return 'catalog';
  }
  return withCapability.has(pluginId) ? 'capability' : 'orphan';
}

export function placeRejections(input: {
  readonly rejected: readonly RejectedSlashCommand[];
  readonly catalog: readonly PluginCatalogRow[];
  readonly capabilities: readonly CapabilityRow[];
  /** 页面上的「停用」按钮可用（`onSetCapabilityEnabled` 给了）。 */
  readonly canToggle: boolean;
}): PlacedRejections {
  const configurable = new Set(
    configurableCatalogPlugins(
      input.catalog,
      input.capabilities.map((row) => row.packageName),
    ).map((row) => row.id),
  );
  const withCapability = new Set(input.capabilities.map((row) => row.packageName));
  const partyOf = partiesOf(input);
  const catalog = new Map<string, ShownRejection[]>();
  const capability = new Map<string, ShownRejection[]>();
  const orphan: ShownRejection[] = [];
  input.rejected.forEach((one, index) => {
    const placement = placementOf(one.pluginId, configurable, withCapability);
    const shown: ShownRejection = {
      key: `${index}:${one.pluginId}:${one.name}`,
      name: one.name,
      reason: rejectionReasonOf(one, { placement, partyOf }),
    };
    if (placement === 'catalog') {
      pushInto(catalog, one.pluginId, shown);
    } else if (placement === 'capability') {
      pushInto(capability, one.pluginId, shown);
    } else {
      orphan.push(shown);
    }
  });
  return { catalog, capability, orphan };
}
