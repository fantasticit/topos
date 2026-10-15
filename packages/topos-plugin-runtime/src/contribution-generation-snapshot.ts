import type { PluginIdentity } from '@topos/plugin-node-api';

import type {
  OwnedPluginContribution,
  PluginContributionRegistry,
} from './contribution-registry.js';

type PluginGenerationInvocationGuard = (
  plugin: PluginIdentity,
  record?: OwnedPluginContribution,
) => void;

const invocationGuards = new WeakMap<PluginContributionRegistry, PluginGenerationInvocationGuard>();

export class PluginContributionGenerationDriftError extends Error {
  readonly code = 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT' as const;
  readonly pluginId?: string | undefined;

  constructor(pluginId?: string) {
    super(
      pluginId === undefined
        ? '插件已在本轮准备期间更新，请重新运行。'
        : '插件运行状态不唯一，请重新加载后重试。',
    );
    this.name = 'PluginContributionGenerationDriftError';
    this.pluginId = pluginId;
  }
}

export interface PluginContributionGenerationSnapshot {
  readonly plugins: readonly PluginIdentity[];
  readonly registry: PluginContributionRegistry | undefined;
  assertCurrent(): void;
}

function sameIdentity(left: PluginIdentity, right: PluginIdentity): boolean {
  return (
    left.id === right.id && left.version === right.version && left.generation === right.generation
  );
}

function sortedIdentities(plugins: readonly PluginIdentity[]): readonly PluginIdentity[] {
  return Object.freeze(
    plugins
      .map((plugin) => Object.freeze({ ...plugin }))
      .sort(
        (left, right) =>
          left.id.localeCompare(right.id) ||
          left.generation - right.generation ||
          left.version.localeCompare(right.version),
      ),
  );
}

function immutableRegistry(
  source: PluginContributionRegistry,
  plugins: readonly PluginIdentity[],
  records: readonly OwnedPluginContribution[],
): PluginContributionRegistry {
  const manifests = new Map(plugins.map((plugin) => [plugin, source.manifestOf(plugin)] as const));
  const catalogManifests = source.manifests();
  const readonlyError = (): never => {
    throw new Error('PLUGIN_CONTRIBUTION_SNAPSHOT_READ_ONLY');
  };
  const view = Object.freeze({
    declareManifest: readonlyError,
    manifests: () => catalogManifests,
    register: readonlyError,
    list: (kind?: string) =>
      Object.freeze(records.filter((record) => kind === undefined || record.kind === kind)),
    beginActivation: readonlyError,
    completeActivation: async () => readonlyError(),
    failActivation: readonlyError,
    generationState: (plugin: PluginIdentity) => source.generationState(plugin),
    activePlugins: () => plugins,
    manifestOf: (plugin: PluginIdentity) =>
      [...manifests].find(([candidate]) => sameIdentity(candidate, plugin))?.[1],
    onActivate: () => () => undefined,
    onDrain: (listener: Parameters<PluginContributionRegistry['onDrain']>[0]) =>
      source.onDrain(listener),
    drain: async () => readonlyError(),
  });
  invocationGuards.set(view, (plugin, record) => {
    const active = source.activePlugins().filter((candidate) => candidate.id === plugin.id);
    if (
      source.generationState(plugin) !== 'active' ||
      active.length !== 1 ||
      !sameIdentity(active[0] as PluginIdentity, plugin) ||
      (record !== undefined && !source.list(record.kind).includes(record))
    ) {
      throw new PluginContributionGenerationDriftError();
    }
  });
  return view;
}

/** 对从不可变装配快照签发的回调执行 live generation 校验。 */
export function assertPluginContributionGenerationActive(
  registry: PluginContributionRegistry | undefined,
  plugin: PluginIdentity,
  record?: OwnedPluginContribution,
): void {
  if (registry === undefined) {
    throw new PluginContributionGenerationDriftError();
  }
  const snapshotGuard = invocationGuards.get(registry);
  if (snapshotGuard !== undefined) {
    snapshotGuard(plugin, record);
    return;
  }
  const active = registry.activePlugins().filter((candidate) => candidate.id === plugin.id);
  if (
    registry.generationState(plugin) !== 'active' ||
    active.length !== 1 ||
    !sameIdentity(active[0] as PluginIdentity, plugin) ||
    (record !== undefined && !registry.list(record.kind).includes(record))
  ) {
    throw new PluginContributionGenerationDriftError();
  }
}

/** 捕获不可变贡献记录；组合根在装配与 ready 后各校验一次 live generation。 */
export function capturePluginContributionGenerationSnapshot(
  source: PluginContributionRegistry | undefined,
  enabledPluginIds?: ReadonlySet<string>,
): PluginContributionGenerationSnapshot {
  if (source === undefined) {
    return Object.freeze({
      plugins: Object.freeze([]),
      registry: undefined,
      assertCurrent() {},
    });
  }
  const plugins = sortedIdentities(
    source
      .activePlugins()
      .filter((plugin) => enabledPluginIds === undefined || enabledPluginIds.has(plugin.id)),
  );
  const duplicate = plugins.find(
    (plugin, index) => plugins.findIndex((one) => one.id === plugin.id) !== index,
  );
  if (duplicate !== undefined) {
    throw new PluginContributionGenerationDriftError(duplicate.id);
  }
  const records = Object.freeze(
    source.list().filter((record) => plugins.some((plugin) => sameIdentity(plugin, record.plugin))),
  );
  return Object.freeze({
    plugins,
    registry: immutableRegistry(source, plugins, records),
    assertCurrent() {
      const current = sortedIdentities(
        source
          .activePlugins()
          .filter((plugin) => enabledPluginIds === undefined || enabledPluginIds.has(plugin.id)),
      );
      const currentRecords = source
        .list()
        .filter((record) => plugins.some((plugin) => sameIdentity(plugin, record.plugin)));
      if (
        current.length !== plugins.length ||
        current.some((plugin, index) => !sameIdentity(plugin, plugins[index] as PluginIdentity)) ||
        plugins.some((plugin) => source.generationState(plugin) !== 'active') ||
        currentRecords.length !== records.length ||
        currentRecords.some((record, index) => record !== records[index])
      ) {
        throw new PluginContributionGenerationDriftError();
      }
    },
  });
}
