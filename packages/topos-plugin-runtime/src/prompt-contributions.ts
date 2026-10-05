import type { PluginPromptContribution } from '@topos/plugin-node-api';
import { pluginPromptFlag } from '@topos/core';

import type { PluginContributionRegistry } from './contribution-registry.js';

// 与 core `FLAG_CONDITION` 去掉可选 `!` 后的 bare-name 语法逐字一致。
const FLAG_NAME = /^[A-Za-z_][A-Za-z0-9_.]*$/u;

export type PluginPromptFlagDeclarationErrorCode =
  'PLUGIN_PROMPT_FLAG_DECLARATION_INVALID' | 'PLUGIN_PROMPT_FLAG_OWNER_CONFLICT';

export class PluginPromptFlagDeclarationError extends Error {
  readonly code: PluginPromptFlagDeclarationErrorCode;
  readonly flagName?: string | undefined;

  constructor(code: PluginPromptFlagDeclarationErrorCode, message: string, flagName?: string) {
    super(message);
    this.name = 'PluginPromptFlagDeclarationError';
    this.code = code;
    this.flagName = flagName;
  }
}

export interface MaterializedPluginPromptFlagDeclarations {
  readonly flags: Readonly<Record<string, boolean>>;
  readonly owners: ReadonlyMap<string, string>;
}

function objectOf(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

function flagNamesOf(record: {
  readonly plugin: { readonly id: string };
  readonly id: string;
  readonly value: unknown;
}): readonly string[] {
  const value = objectOf(record.value) as PluginPromptContribution | undefined;
  const flagNames = value?.flagNames;
  if (flagNames === undefined) {
    return [];
  }
  if (!Array.isArray(flagNames)) {
    throw new PluginPromptFlagDeclarationError(
      'PLUGIN_PROMPT_FLAG_DECLARATION_INVALID',
      `插件 ${record.plugin.id} 的提示词贡献 ${record.id} 必须用字符串数组声明 flagNames。`,
    );
  }
  const seen = new Set<string>();
  for (const flagName of flagNames) {
    if (typeof flagName !== 'string' || !FLAG_NAME.test(flagName) || seen.has(flagName)) {
      throw new PluginPromptFlagDeclarationError(
        'PLUGIN_PROMPT_FLAG_DECLARATION_INVALID',
        `插件 ${record.plugin.id} 的提示词贡献 ${record.id} 声明了非法或重复标志。`,
        typeof flagName === 'string' ? flagName : undefined,
      );
    }
    seen.add(flagName);
  }
  return flagNames;
}

/** 动态提示标志先按声明全集置假；真正取值只能由 owner 的本轮运行附件覆盖。 */
export function materializePluginPromptFlagDeclarations(
  registry: PluginContributionRegistry | undefined,
  availablePluginIds?: ReadonlySet<string>,
): MaterializedPluginPromptFlagDeclarations {
  const records = (registry?.list('prompt') ?? []).filter(
    (record) => availablePluginIds === undefined || availablePluginIds.has(record.plugin.id),
  );
  const owners = new Map<string, string>();
  const syntheticOwners = new Map<string, Set<string>>();
  for (const record of records) {
    const syntheticFlag = pluginPromptFlag(record.plugin.id);
    const flagOwners = syntheticOwners.get(syntheticFlag) ?? new Set<string>();
    flagOwners.add(record.plugin.id);
    syntheticOwners.set(syntheticFlag, flagOwners);
  }
  for (const [flagName, flagOwners] of syntheticOwners) {
    if (flagOwners.size === 1) {
      const [owner] = flagOwners;
      if (owner !== undefined) {
        owners.set(flagName, owner);
      }
    }
  }
  for (const record of records) {
    for (const flagName of flagNamesOf(record)) {
      if (syntheticOwners.has(flagName)) {
        throw new PluginPromptFlagDeclarationError(
          'PLUGIN_PROMPT_FLAG_OWNER_CONFLICT',
          `动态提示词标志 ${flagName} 与 catalog 合成标志重名。`,
          flagName,
        );
      }
      const known = owners.get(flagName);
      if (known !== undefined && known !== record.plugin.id) {
        throw new PluginPromptFlagDeclarationError(
          'PLUGIN_PROMPT_FLAG_OWNER_CONFLICT',
          `提示词标志 ${flagName} 同时由 ${known} 与 ${record.plugin.id} 声明。`,
          flagName,
        );
      }
      owners.set(flagName, record.plugin.id);
    }
  }
  const flags = Object.fromEntries(
    [...owners.keys()]
      .filter((name) => !syntheticOwners.has(name))
      .sort()
      .map((name) => [name, false]),
  );
  return Object.freeze({ flags: Object.freeze(flags), owners });
}

/** 动态提示标志先按声明全集置假；真正取值只能由 owner 的本轮运行附件覆盖。 */
export function materializePluginPromptFlags(
  registry: PluginContributionRegistry | undefined,
  availablePluginIds?: ReadonlySet<string>,
): Readonly<Record<string, boolean>> {
  return materializePluginPromptFlagDeclarations(registry, availablePluginIds).flags;
}

/**
 * 组合根自己的提示词标志不属于插件名字空间。插件目录若声明同名标志，必须在合并前
 * fail closed；否则后写入的 catalog/run 值会悄悄接管宿主策略。
 */
export function assertNoReservedPluginPromptFlags(
  pluginFlags: Readonly<Record<string, boolean>>,
  reservedFlags: Readonly<Record<string, boolean>>,
): void {
  const conflict = Object.keys(pluginFlags).find((name) =>
    Object.prototype.hasOwnProperty.call(reservedFlags, name),
  );
  if (conflict === undefined) {
    return;
  }
  throw new PluginPromptFlagDeclarationError(
    'PLUGIN_PROMPT_FLAG_OWNER_CONFLICT',
    `插件提示词标志 ${conflict} 与组合根保留标志重名。`,
    conflict,
  );
}
