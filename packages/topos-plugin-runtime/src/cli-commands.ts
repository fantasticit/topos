import type {
  PluginAppActionContext,
  PluginAppActionContribution,
  PluginCliCommandContext,
  PluginCliCommandContribution,
  PluginProcessAppActionContext,
} from '@topos/plugin-node-api';
import type { PluginCliCommandDeclaration } from '@topos/plugin-contract';
import type { WorkspaceContext } from '@topos/core';
import type { PluginCommandSource } from '@topos/core/plugin-commands';

import type {
  OwnedPluginContribution,
  PluginContributionRegistry,
} from './contribution-registry.js';
import {
  assertPluginContributionGenerationActive,
  capturePluginContributionGenerationSnapshot,
  type PluginContributionGenerationSnapshot,
} from './contribution-generation-snapshot.js';
import { invokeGuardedPluginContribution } from './generation-invocation-guards.js';

function commandOf(value: unknown, id: string): PluginCliCommandContribution {
  if (
    typeof value !== 'object' ||
    value === null ||
    typeof (value as { readonly execute?: unknown }).execute !== 'function'
  ) {
    throw new TypeError(`CLI 命令贡献 ${id} 必须提供 execute()。`);
  }
  return value as PluginCliCommandContribution;
}

export interface MaterializedPluginCliCommandGeneration {
  readonly commands: ReadonlyMap<string, PluginCliCommandContribution>;
  readonly listings: readonly PluginCliCommandDeclaration[];
}

export interface MaterializedPluginCommandGeneration {
  readonly cli: MaterializedPluginCliCommandGeneration;
  readonly appCommandSources: readonly PluginCommandSource[];
  workspaceCommandReservations(workspace: WorkspaceContext): Promise<readonly string[]>;
  processCommandReservations(context: PluginProcessAppActionContext): Promise<readonly string[]>;
}

async function commandReservations(
  snapshot: PluginContributionGenerationSnapshot,
  records: readonly OwnedPluginContribution[],
  context: PluginAppActionContext | PluginProcessAppActionContext,
  field: 'reservedCommandNames' | 'reservedProcessCommandNames',
): Promise<readonly string[]> {
  const names = new Set<string>();
  for (const record of records) {
    if (typeof record.value !== 'object' || record.value === null) {
      continue;
    }
    const contribution = record.value as PluginAppActionContribution;
    const reserve = contribution[field];
    if (typeof reserve !== 'function') {
      continue;
    }
    const reserved = await invokeGuardedPluginContribution(snapshot.registry, record, () =>
      field === 'reservedCommandNames'
        ? contribution.reservedCommandNames?.(context as PluginAppActionContext)
        : contribution.reservedProcessCommandNames?.(context as PluginProcessAppActionContext),
    );
    for (const name of reserved ?? []) {
      names.add(name);
    }
  }
  return Object.freeze([...names]);
}

function guardedCommand(
  snapshot: PluginContributionGenerationSnapshot,
  record: OwnedPluginContribution,
): PluginCliCommandContribution {
  const command = commandOf(record.value, record.id);
  const assertCurrent = () =>
    assertPluginContributionGenerationActive(snapshot.registry, record.plugin, record);
  return Object.freeze({
    execute(context: PluginCliCommandContext) {
      assertCurrent();
      let result: number | Promise<number>;
      try {
        result = command.execute(context);
      } catch (error) {
        assertCurrent();
        throw error;
      }
      if (typeof result === 'number') {
        assertCurrent();
        return result;
      }
      return Promise.resolve(result).then(
        (code) => {
          assertCurrent();
          return code;
        },
        (error: unknown) => {
          assertCurrent();
          throw error;
        },
      );
    },
  });
}

/** 从同一 frozen generation 物化 CLI listing/execute 与 App command sources。 */
export function materializePluginCommandGeneration(
  snapshot: PluginContributionGenerationSnapshot,
): MaterializedPluginCommandGeneration {
  const registry = snapshot.registry;
  const cliRecords = registry?.list('cli-command') ?? [];
  const commands = new Map<string, PluginCliCommandContribution>();
  const owners = new Map<string, string>();
  for (const record of cliRecords) {
    const owner = owners.get(record.id);
    if (owner !== undefined) {
      throw new Error(`CLI 命令 ${record.id} 同时由 ${owner} 与 ${record.plugin.id} 声明。`);
    }
    owners.set(record.id, record.plugin.id);
    commands.set(record.id, guardedCommand(snapshot, record));
  }
  const listings = cliRecords.flatMap((record) => {
    const declaration = registry
      ?.manifestOf(record.plugin)
      ?.declares.cliCommands?.find((candidate) => candidate.id === record.id);
    return declaration === undefined ? [] : [declaration];
  });
  const appCommands = new Map<string, unknown[]>();
  const appActionRecords = registry?.list('app-action') ?? [];
  for (const record of appActionRecords) {
    if (typeof record.value !== 'object' || record.value === null) {
      continue;
    }
    const values = (record.value as Readonly<Record<string, unknown>>).commands;
    if (!Array.isArray(values)) {
      continue;
    }
    appCommands.set(record.plugin.id, [...(appCommands.get(record.plugin.id) ?? []), ...values]);
  }
  const appCommandSources = [...appCommands].map(([pluginId, values]) =>
    Object.freeze({ pluginId, commands: Object.freeze(values) }),
  );
  return Object.freeze({
    cli: Object.freeze({
      commands,
      listings: Object.freeze(listings.sort((left, right) => left.id.localeCompare(right.id))),
    }),
    appCommandSources: Object.freeze(appCommandSources),
    workspaceCommandReservations(workspace: WorkspaceContext) {
      return commandReservations(snapshot, appActionRecords, { workspace }, 'reservedCommandNames');
    },
    processCommandReservations(context: PluginProcessAppActionContext) {
      return commandReservations(
        snapshot,
        appActionRecords,
        context,
        'reservedProcessCommandNames',
      );
    },
  });
}

/** 由激活后的贡献表解析顶层命令；命令名冲突必须在执行任一插件代码前失败。 */
export function materializePluginCliCommands(
  registry: PluginContributionRegistry | undefined,
): ReadonlyMap<string, PluginCliCommandContribution> {
  return materializePluginCommandGeneration(capturePluginContributionGenerationSnapshot(registry))
    .cli.commands;
}

/** 只展示清单声明与当前活跃注册表交集中的命令。 */
export function materializePluginCliCommandListings(
  registry: PluginContributionRegistry | undefined,
): readonly PluginCliCommandDeclaration[] {
  return materializePluginCommandGeneration(capturePluginContributionGenerationSnapshot(registry))
    .cli.listings;
}
