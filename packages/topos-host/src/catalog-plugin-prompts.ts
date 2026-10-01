import { pluginPromptFlag, type PromptDirectory } from '@topos/core';

import type { ToposHost } from './host.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';

function activePluginIds(host: ToposHost): ReadonlySet<string> {
  return new Set(
    pluginCatalogOf(host)
      .filter((entry) => entry.state === 'active' || entry.state === 'degraded')
      .map((entry) => entry.manifest.id),
  );
}

function directoryOf(value: unknown, pluginId: string): PromptDirectory | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const dir = (value as Readonly<Record<string, unknown>>).dir;
  return typeof dir === 'string'
    ? Object.freeze({ dir, origin: Object.freeze({ kind: 'plugin' as const, plugin: pluginId }) })
    : undefined;
}

interface CatalogPromptProjection {
  readonly dirs: readonly PromptDirectory[];
  readonly flags: Readonly<Record<string, boolean>>;
}

/** 目录与标志同一次投影，杜绝只接上一半导致提示词静默消失或装配失败。 */
export function catalogPluginPromptsOf(
  host: ToposHost,
  enabledPluginIds: ReadonlySet<string> = activePluginIds(host),
): CatalogPromptProjection {
  const active = activePluginIds(host);
  const records = (host.pluginContributions?.list('prompt') ?? []).filter((record) =>
    active.has(record.plugin.id),
  );
  const ownersByFlag = new Map<string, Set<string>>();
  for (const record of records) {
    const flag = pluginPromptFlag(record.plugin.id);
    const owners = ownersByFlag.get(flag) ?? new Set<string>();
    owners.add(record.plugin.id);
    ownersByFlag.set(flag, owners);
  }
  const flags: Record<string, boolean> = {};
  const accepted = new Set<string>();
  for (const [flag, owners] of ownersByFlag) {
    const owner = [...owners][0];
    const enabled = owners.size === 1 && owner !== undefined && enabledPluginIds.has(owner);
    flags[flag] = enabled;
    if (owners.size === 1 && owner !== undefined) {
      accepted.add(owner);
    }
  }
  const seen = new Set<string>();
  const dirs = records.flatMap((record) => {
    if (!accepted.has(record.plugin.id)) {
      return [];
    }
    const directory = directoryOf(record.value, record.plugin.id);
    if (directory === undefined || seen.has(`${record.plugin.id}\0${directory.dir}`)) {
      return [];
    }
    seen.add(`${record.plugin.id}\0${directory.dir}`);
    return [directory];
  });
  return Object.freeze({ dirs: Object.freeze(dirs), flags: Object.freeze(flags) });
}
