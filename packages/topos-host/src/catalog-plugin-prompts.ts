import { pluginPromptFlag, type PromptDirectory } from '@topos/core';
import { ARTIFACT_PROMPT_FLAG } from '@topos/plugin-artifact';
import { MEMORY_PROMPT_FLAG } from '@topos/plugin-memory';
import {
  assertNoReservedPluginPromptFlags,
  materializePluginPromptFlagDeclarations,
  PluginPromptFlagDeclarationError,
} from '@topos/plugin-runtime';
import type { PluginContributionRegistry } from '@topos/plugin-runtime';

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

const retainedFlagOwners = new WeakMap<ToposHost, Map<string, string>>();

export const HOST_RESERVED_PROMPT_FLAGS: Readonly<Record<string, boolean>> = Object.freeze({
  [ARTIFACT_PROMPT_FLAG]: false,
  [MEMORY_PROMPT_FLAG]: false,
  externalAgent: false,
});

function declaredFlagsOf(
  host: ToposHost,
  active: ReadonlySet<string>,
  contributions: PluginContributionRegistry | undefined,
  reservedFlags: Readonly<Record<string, boolean>>,
  reservedConflict: 'throw' | 'omit',
) {
  const retained = retainedFlagOwners.get(host) ?? new Map<string, string>();
  const declarations = materializePluginPromptFlagDeclarations(contributions, active);
  const declaredFlags = Object.fromEntries(
    [...declarations.owners.keys()].map((name) => [name, false]),
  );
  const conflicts = new Set(
    Object.keys(declaredFlags).filter((name) => Object.hasOwn(reservedFlags, name)),
  );
  if (reservedConflict === 'throw') {
    assertNoReservedPluginPromptFlags(declaredFlags, reservedFlags);
  }
  const rejectedOwners = new Set(
    [...conflicts]
      .map((name) => declarations.owners.get(name))
      .filter((owner): owner is string => owner !== undefined),
  );
  for (const [name, owner] of declarations.owners) {
    if (rejectedOwners.has(owner)) {
      continue;
    }
    const knownOwner = retained.get(name);
    if (knownOwner !== undefined && knownOwner !== owner) {
      throw new PluginPromptFlagDeclarationError(
        'PLUGIN_PROMPT_FLAG_OWNER_CONFLICT',
        `提示词标志 ${name} 不能从 ${knownOwner} 转交给 ${owner}。`,
        name,
      );
    }
    retained.set(name, owner);
  }
  retainedFlagOwners.set(host, retained);
  return Object.freeze({
    flags: Object.fromEntries([...retained.keys()].sort().map((name) => [name, false])),
    rejectedOwners,
  });
}

/** 目录与标志同一次投影，杜绝只接上一半导致提示词静默消失或装配失败。 */
export function catalogPluginPromptsOf(
  host: ToposHost,
  enabledPluginIds: ReadonlySet<string> = activePluginIds(host),
  contributions: PluginContributionRegistry | undefined = host.pluginContributions,
  availablePluginIds: ReadonlySet<string> = activePluginIds(host),
  reservedFlags: Readonly<Record<string, boolean>> = HOST_RESERVED_PROMPT_FLAGS,
  reservedConflict: 'throw' | 'omit' = 'throw',
): CatalogPromptProjection {
  const active = availablePluginIds;
  const declared = declaredFlagsOf(host, active, contributions, reservedFlags, reservedConflict);
  const records = (contributions?.list('prompt') ?? []).filter(
    (record) => active.has(record.plugin.id) && !declared.rejectedOwners.has(record.plugin.id),
  );
  const ownersByFlag = new Map<string, Set<string>>();
  for (const record of records) {
    const flag = pluginPromptFlag(record.plugin.id);
    const owners = ownersByFlag.get(flag) ?? new Set<string>();
    owners.add(record.plugin.id);
    ownersByFlag.set(flag, owners);
  }
  const flags: Record<string, boolean> = { ...declared.flags };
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
