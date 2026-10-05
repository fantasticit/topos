import { pluginPromptFlag, type PromptDirectory } from '@topos/core';
import type { PluginCommandSource } from '@topos/core/plugin-commands';
import { ARTIFACT_PROMPT_FLAG } from '@topos/plugin-artifact';
import { MEMORY_PROMPT_FLAG } from '@topos/plugin-memory';
import {
  assertNoReservedPluginPromptFlags,
  materializePluginPromptFlagDeclarations,
  type PluginContributionRegistry,
} from '@topos/plugin-runtime';

export interface PromptProjection {
  readonly dirs: readonly PromptDirectory[];
  readonly flags: Readonly<Record<string, boolean>>;
  readonly owners: ReadonlyMap<string, string>;
}

export const CLI_RESERVED_PROMPT_FLAGS: Readonly<Record<string, boolean>> = Object.freeze({
  [ARTIFACT_PROMPT_FLAG]: false,
  [MEMORY_PROMPT_FLAG]: false,
  externalAgent: false,
});

/** 标准目录贡献的提示词目录与标志一次投影；CLI 不枚举任何具体插件。 */
export function catalogPluginPromptsOf(
  registry: PluginContributionRegistry | undefined,
  enabledPluginIds?: ReadonlySet<string>,
  reservedFlags: Readonly<Record<string, boolean>> = CLI_RESERVED_PROMPT_FLAGS,
  reservedConflict: 'throw' | 'omit' = 'throw',
): PromptProjection {
  const declarations = materializePluginPromptFlagDeclarations(registry);
  const declaredFlags = Object.fromEntries(
    [...declarations.owners.keys()].map((name) => [name, false]),
  );
  const conflicts = new Set(
    Object.keys(declaredFlags).filter((name) => Object.hasOwn(reservedFlags, name)),
  );
  if (reservedConflict === 'throw') {
    assertNoReservedPluginPromptFlags(
      Object.fromEntries(
        [...conflicts]
          .filter((name) => {
            const owner = declarations.owners.get(name);
            return owner !== undefined && (enabledPluginIds?.has(owner) ?? true);
          })
          .map((name) => [name, false]),
      ),
      reservedFlags,
    );
  }
  const rejectedOwners = new Set(
    [...conflicts]
      .map((name) => declarations.owners.get(name))
      .filter((owner): owner is string => owner !== undefined),
  );
  const acceptedDeclarationOwners = new Map(
    [...declarations.owners].filter(([, owner]) => !rejectedOwners.has(owner)),
  );
  const records = (registry?.list('prompt') ?? []).filter(
    (record) => !rejectedOwners.has(record.plugin.id),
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
    flags[flag] =
      owners.size === 1 &&
      owner !== undefined &&
      (enabledPluginIds === undefined || enabledPluginIds.has(owner));
    if (owners.size === 1 && owner !== undefined) {
      accepted.add(owner);
    }
  }
  Object.assign(
    flags,
    Object.fromEntries(
      Object.entries(declarations.flags).filter(([name]) => acceptedDeclarationOwners.has(name)),
    ),
  );
  const seen = new Set<string>();
  const dirs = records.flatMap((record) => {
    if (
      !accepted.has(record.plugin.id) ||
      typeof record.value !== 'object' ||
      record.value === null
    ) {
      return [];
    }
    const dir = (record.value as Readonly<Record<string, unknown>>).dir;
    const key = `${record.plugin.id}\0${String(dir)}`;
    if (typeof dir !== 'string' || seen.has(key)) {
      return [];
    }
    seen.add(key);
    return [
      Object.freeze({
        dir,
        origin: Object.freeze({ kind: 'plugin' as const, plugin: record.plugin.id }),
      }),
    ];
  });
  return Object.freeze({
    dirs: Object.freeze(dirs),
    flags: Object.freeze(flags),
    owners: acceptedDeclarationOwners,
  });
}

/** 标准 app-action 贡献按所有者合并成核心命令裁决器的输入。 */
export function catalogPluginCommandSourcesOf(
  registry: PluginContributionRegistry | undefined,
): readonly PluginCommandSource[] {
  const byPlugin = new Map<string, unknown[]>();
  for (const record of registry?.list('app-action') ?? []) {
    if (typeof record.value !== 'object' || record.value === null) {
      continue;
    }
    const commands = (record.value as Readonly<Record<string, unknown>>).commands;
    if (!Array.isArray(commands)) {
      continue;
    }
    byPlugin.set(record.plugin.id, [...(byPlugin.get(record.plugin.id) ?? []), ...commands]);
  }
  return Object.freeze(
    [...byPlugin].map(
      ([pluginId, commands]) =>
        Object.freeze({ pluginId, commands: Object.freeze(commands) }) as PluginCommandSource,
    ),
  );
}
