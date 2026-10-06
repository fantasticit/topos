import type {
  AgentConfig,
  ProcessContext,
  SessionContext,
  Tool,
  WorkspaceContext,
} from '@topos/core';
import {
  PLUGIN_EXTENSION_SLOTS_CONFIG_KEY,
  type AuxiliaryModelBindingAccess,
} from '@topos/plugin-node-api';
import type {
  PluginAppActionContribution,
  PluginDiagnosticContribution,
  PluginDiagnosticResult,
  PluginExpertPackageProjectionContribution,
  PluginExternalInputContribution,
  PluginPromptContribution,
  PluginRunContext,
  PluginRunAttachment,
  PluginRunAttachmentContext,
  PluginRunContribution,
  PluginRunPreparation,
  PluginRunPreparationContext,
} from '@topos/plugin-node-api';

import type { PluginContributionRegistry } from './contribution-registry.js';
import {
  acquirePluginRunAttachmentGeneration,
  closePluginRunAttachmentErrors,
  managePluginRunAttachments,
} from './run-attachment-lifecycle.js';
import { restoreTrustedRunConfig, trustedRunConfig } from './run-config-invariants.js';
import { assertPluginContributionGenerationActive } from './contribution-generation-snapshot.js';
import { materializePluginPromptFlagDeclarations } from './prompt-contributions.js';
import { ownerAuxiliaryModelAccess } from './owner-auxiliary-model-access.js';

export {
  materializeAgentContributions,
  type MaterializedAgentContributions,
} from './agent-materialization.js';

export interface MaterializedPluginRunContributions {
  readonly extensions: Readonly<Record<string, unknown>>;
  readonly promptVars: Readonly<Record<string, string>>;
  readonly promptFlags: Readonly<Record<string, boolean>>;
  readonly optionalExpertToolNames: readonly string[];
}

export interface ActivePluginRunContributions {
  readonly config: PluginRunAttachmentContext['config'];
  ready(agent: { readonly tools: readonly Tool[] }, config: AgentConfig): Promise<void>;
  close(): Promise<void>;
}

export interface PlannedPluginRunPreparations {
  readonly required: boolean;
  wait(): Promise<void>;
}

function bindRunExtensionSlots(
  config: PluginRunAttachmentContext['config'],
  extensionSlots: PluginRunAttachmentContext['extensionSlots'],
): PluginRunAttachmentContext['config'] {
  if (extensionSlots === undefined) {
    return config;
  }
  return Object.freeze({
    ...config,
    extensions: Object.freeze({
      ...(config.extensions ?? {}),
      [PLUGIN_EXTENSION_SLOTS_CONFIG_KEY]: extensionSlots,
    }),
  });
}

function assertRunExtensionSlotsPreserved(
  config: PluginRunAttachmentContext['config'],
  extensionSlots: PluginRunAttachmentContext['extensionSlots'],
  pluginId: string,
): void {
  if (
    extensionSlots !== undefined &&
    config.extensions?.[PLUGIN_EXTENSION_SLOTS_CONFIG_KEY] !== extensionSlots
  ) {
    throw new Error(
      `PLUGIN_RUN_RESERVED_EXTENSION_OVERRIDE：插件 ${pluginId} 不得覆盖平台运行期扩展槽。`,
    );
  }
}

/** 专家包的插件字段由各自所有者投影；同名字段不得按激活顺序静默覆盖。 */
export async function materializeExpertPackageProjection(
  registry: PluginContributionRegistry | undefined,
  expertPackage: import('@topos/core').LoadedExpertPackage,
  base: Readonly<Record<string, unknown>> = {},
  enabledPluginIds?: ReadonlySet<string>,
): Promise<Readonly<Record<string, unknown>>> {
  const projection: Record<string, unknown> = { ...base };
  const owners = new Map(Object.keys(base).map((field) => [field, 'platform']));
  const records = (registry?.list('expert-package-projection') ?? []).filter(
    (record) => enabledPluginIds === undefined || enabledPluginIds.has(record.plugin.id),
  );
  for (const record of records) {
    const value = objectOf(record.value) as PluginExpertPackageProjectionContribution | undefined;
    if (typeof value?.project !== 'function') {
      continue;
    }
    assertPluginContributionGenerationActive(registry, record.plugin, record);
    const projected = await value.project(expertPackage);
    assertPluginContributionGenerationActive(registry, record.plugin, record);
    for (const [field, resolved] of Object.entries(projected)) {
      const owner = owners.get(field);
      if (owner !== undefined) {
        throw new Error(
          `DUPLICATE_EXPERT_PACKAGE_PROJECTION：${field} 同时由 ${owner} 与 ${record.plugin.id} 提供`,
        );
      }
      owners.set(field, record.plugin.id);
      projection[field] = resolved;
    }
  }
  return Object.freeze(projection);
}

/** 外部运行时输入由已启用插件按声明顺序依次转换；平台不解释文本中的领域文法。 */
export async function materializePluginExternalInput(
  registry: PluginContributionRegistry | undefined,
  context: SessionContext,
  sourceText: string,
  enabledPluginIds?: ReadonlySet<string>,
): Promise<string> {
  const records = (registry?.list('input-transform') ?? [])
    .filter((record) => enabledPluginIds === undefined || enabledPluginIds.has(record.plugin.id))
    .map((record) => ({
      record,
      value: objectOf(record.value) as PluginExternalInputContribution | undefined,
    }))
    .filter(
      (entry): entry is typeof entry & { value: PluginExternalInputContribution } =>
        typeof entry.value?.transform === 'function' && Number.isFinite(entry.value.order),
    )
    .sort(
      (left, right) =>
        left.value.order - right.value.order ||
        left.record.plugin.id.localeCompare(right.record.plugin.id) ||
        left.record.id.localeCompare(right.record.id),
    );
  let text = sourceText;
  for (const entry of records) {
    assertPluginContributionGenerationActive(registry, entry.record.plugin, entry.record);
    text = await entry.value.transform(context, text);
    assertPluginContributionGenerationActive(registry, entry.record.plugin, entry.record);
  }
  return text;
}

function objectOf(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

function unique<T>(values: readonly T[]): readonly T[] {
  return Object.freeze([...new Set(values)]);
}

/** 插件按本轮事实投影自己的配置与提示词；同名所有权冲突一律拒绝。 */
export async function materializePluginRunContributions(
  registry: PluginContributionRegistry | undefined,
  context: PluginRunContext,
  enabledPluginIds?: ReadonlySet<string>,
  auxiliaryModels?: AuxiliaryModelBindingAccess,
): Promise<MaterializedPluginRunContributions> {
  const extensions: Record<string, unknown> = {};
  const promptVars: Record<string, string> = {};
  const promptFlags: Record<string, boolean> = {};
  const optionalExpertToolNames: string[] = [];
  const extensionOwners = new Map<string, string>();
  const promptVarOwners = new Map<string, string>();
  const promptFlagOwners = new Map<string, string>();
  const promptFlagDeclarations = materializePluginPromptFlagDeclarations(
    registry,
    enabledPluginIds,
  );
  const records = (registry?.list('run') ?? []).filter(
    (record) => enabledPluginIds === undefined || enabledPluginIds.has(record.plugin.id),
  );
  for (const record of records) {
    const value = objectOf(record.value) as PluginRunContribution | undefined;
    if (typeof value?.materialize !== 'function') {
      continue;
    }
    assertPluginContributionGenerationActive(registry, record.plugin, record);
    const resolved = await value.materialize({
      ...context,
      ...(registry === undefined
        ? {}
        : { auxiliaryModels: ownerAuxiliaryModelAccess(registry, record, auxiliaryModels) }),
    });
    assertPluginContributionGenerationActive(registry, record.plugin, record);
    for (const [key, extension] of Object.entries(resolved.extensions ?? {})) {
      const owner = extensionOwners.get(key);
      if (owner !== undefined) {
        throw new Error(
          `DUPLICATE_PLUGIN_RUN_EXTENSION：${key} 同时由 ${owner} 与 ${record.plugin.id} 提供`,
        );
      }
      extensionOwners.set(key, record.plugin.id);
      extensions[key] = extension;
    }
    for (const [name, text] of Object.entries(resolved.promptVars ?? {})) {
      const owner = promptVarOwners.get(name);
      if (owner !== undefined) {
        throw new Error(
          `DUPLICATE_PLUGIN_RUN_PROMPT_VAR：${name} 同时由 ${owner} 与 ${record.plugin.id} 提供`,
        );
      }
      promptVarOwners.set(name, record.plugin.id);
      promptVars[name] = text;
    }
    for (const [name, enabled] of Object.entries(resolved.promptFlags ?? {})) {
      const declaredOwner = promptFlagDeclarations.owners.get(name);
      if (
        !Object.hasOwn(promptFlagDeclarations.flags, name) ||
        declaredOwner !== record.plugin.id
      ) {
        throw new Error(
          `PLUGIN_RUN_PROMPT_FLAG_UNDECLARED：插件 ${record.plugin.id} 不得给未由自己声明的提示词标志 ${name} 赋值。`,
        );
      }
      const owner = promptFlagOwners.get(name);
      if (owner !== undefined) {
        throw new Error(
          `DUPLICATE_PLUGIN_RUN_PROMPT_FLAG：${name} 同时由 ${owner} 与 ${record.plugin.id} 赋值`,
        );
      }
      promptFlagOwners.set(name, record.plugin.id);
      Object.defineProperty(promptFlags, name, {
        value: enabled,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    optionalExpertToolNames.push(...(resolved.optionalExpertToolNames ?? []));
  }
  return Object.freeze({
    extensions: Object.freeze(extensions),
    promptVars: Object.freeze(promptVars),
    promptFlags: Object.freeze(promptFlags),
    optionalExpertToolNames: unique(optionalExpertToolNames),
  });
}

/** 运行附件顺序应用、逆序释放；任一附件装配失败时先回滚已经打开的前置附件。 */
export async function activatePluginRunContributions(
  registry: PluginContributionRegistry | undefined,
  context: PluginRunAttachmentContext,
  enabledPluginIds?: ReadonlySet<string>,
): Promise<ActivePluginRunContributions> {
  const trusted = trustedRunConfig(bindRunExtensionSlots(context.config, context.extensionSlots));
  let config = trusted;
  const attachments: PluginRunAttachment[] = [];
  const records = (registry?.list('run') ?? []).filter(
    (record) => enabledPluginIds === undefined || enabledPluginIds.has(record.plugin.id),
  );
  try {
    for (const record of records) {
      const contribution = objectOf(record.value) as PluginRunContribution | undefined;
      if (typeof contribution?.attach !== 'function') {
        continue;
      }
      const attach = contribution.attach;
      assertPluginContributionGenerationActive(registry, record.plugin, record);
      const attachment = await acquirePluginRunAttachmentGeneration(registry, record.plugin, () =>
        attach({ ...context, config }),
      );
      attachments.push(
        Object.freeze({
          ...attachment,
          close: () => attachment.close(),
          ...(attachment.ready === undefined
            ? {}
            : {
                async ready(...args: Parameters<NonNullable<PluginRunAttachment['ready']>>) {
                  assertPluginContributionGenerationActive(registry, record.plugin, record);
                  await attachment.ready?.(...args);
                  assertPluginContributionGenerationActive(registry, record.plugin, record);
                },
              }),
        }),
      );
      assertPluginContributionGenerationActive(registry, record.plugin, record);
      assertRunExtensionSlotsPreserved(attachment.config, context.extensionSlots, record.plugin.id);
      config = restoreTrustedRunConfig(trusted, attachment.config, record.plugin.id);
    }
  } catch (error) {
    const rollbackErrors = await closePluginRunAttachmentErrors(attachments);
    if (rollbackErrors.length > 0) {
      throw new AggregateError(
        [error, ...rollbackErrors],
        `插件运行附件装配失败，且回滚期间发生 ${String(rollbackErrors.length)} 个错误。`,
        { cause: error },
      );
    }
    throw error;
  }
  return managePluginRunAttachments(config, attachments);
}

/** 先完成无交互的轻量规划，再由组合根决定是否把等待任务放到运行预算之外。 */
export async function planPluginRunPreparations(
  registry: PluginContributionRegistry | undefined,
  context: PluginRunPreparationContext,
  enabledPluginIds?: ReadonlySet<string>,
  auxiliaryModels?: AuxiliaryModelBindingAccess,
): Promise<PlannedPluginRunPreparations> {
  const preparations: PluginRunPreparation[] = [];
  const records = (registry?.list('run') ?? []).filter(
    (record) => enabledPluginIds === undefined || enabledPluginIds.has(record.plugin.id),
  );
  for (const record of records) {
    const contribution = objectOf(record.value) as PluginRunContribution | undefined;
    if (typeof contribution?.prepare !== 'function') {
      continue;
    }
    assertPluginContributionGenerationActive(registry, record.plugin, record);
    const preparation = await contribution.prepare({
      ...context,
      ...(registry === undefined
        ? {}
        : { auxiliaryModels: ownerAuxiliaryModelAccess(registry, record, auxiliaryModels) }),
    });
    assertPluginContributionGenerationActive(registry, record.plugin, record);
    if (preparation !== undefined) {
      preparations.push(
        Object.freeze({
          async wait() {
            assertPluginContributionGenerationActive(registry, record.plugin, record);
            await preparation.wait();
            assertPluginContributionGenerationActive(registry, record.plugin, record);
          },
        }),
      );
    }
  }
  return Object.freeze({
    required: preparations.length > 0,
    async wait(): Promise<void> {
      for (const preparation of preparations) {
        context.signal.throwIfAborted();
        await preparation.wait();
      }
      context.signal.throwIfAborted();
    },
  });
}

/** 插件按工作区求自己的提示词变量；平台只合并所有权互不冲突的结果。 */
export async function materializePluginPromptVars(
  registry: PluginContributionRegistry | undefined,
  workspace: WorkspaceContext,
  enabledPluginIds?: ReadonlySet<string>,
): Promise<Readonly<Record<string, string>>> {
  const vars: Record<string, string> = {};
  const owners = new Map<string, string>();
  const records = (registry?.list('prompt') ?? []).filter(
    (record) => enabledPluginIds === undefined || enabledPluginIds.has(record.plugin.id),
  );
  for (const record of records) {
    const value = objectOf(record.value) as PluginPromptContribution | undefined;
    if (typeof value?.vars !== 'function') {
      continue;
    }
    assertPluginContributionGenerationActive(registry, record.plugin, record);
    const resolved = await value.vars({ workspace });
    assertPluginContributionGenerationActive(registry, record.plugin, record);
    for (const [name, text] of Object.entries(resolved)) {
      const owner = owners.get(name);
      if (owner !== undefined) {
        throw new Error(
          `DUPLICATE_PLUGIN_PROMPT_VAR：${name} 同时由 ${owner} 与 ${record.plugin.id} 提供`,
        );
      }
      owners.set(name, record.plugin.id);
      vars[name] = text;
    }
  }
  return Object.freeze(vars);
}

/** 插件可保留平台命令共享的名称空间；调用方无需知道名称来自哪种领域资产。 */
export async function materializePluginCommandReservations(
  registry: PluginContributionRegistry | undefined,
  workspace: WorkspaceContext,
  enabledPluginIds?: ReadonlySet<string>,
): Promise<readonly string[]> {
  const names = new Set<string>();
  const records = (registry?.list('app-action') ?? []).filter(
    (record) => enabledPluginIds === undefined || enabledPluginIds.has(record.plugin.id),
  );
  for (const record of records) {
    const value = objectOf(record.value) as PluginAppActionContribution | undefined;
    if (typeof value?.reservedCommandNames !== 'function') {
      continue;
    }
    assertPluginContributionGenerationActive(registry, record.plugin, record);
    const reserved = await value.reservedCommandNames({ workspace });
    assertPluginContributionGenerationActive(registry, record.plugin, record);
    for (const name of reserved) {
      names.add(name);
    }
  }
  return Object.freeze([...names]);
}

/** 尚未打开工作区时，插件按进程根保留平台共享的命令名称空间。 */
export async function materializePluginProcessCommandReservations(
  registry: PluginContributionRegistry | undefined,
  context: { readonly home: string },
  enabledPluginIds?: ReadonlySet<string>,
): Promise<readonly string[]> {
  const names = new Set<string>();
  const records = (registry?.list('app-action') ?? []).filter(
    (record) => enabledPluginIds === undefined || enabledPluginIds.has(record.plugin.id),
  );
  for (const record of records) {
    const value = objectOf(record.value) as PluginAppActionContribution | undefined;
    if (typeof value?.reservedProcessCommandNames !== 'function') {
      continue;
    }
    assertPluginContributionGenerationActive(registry, record.plugin, record);
    const reserved = await value.reservedProcessCommandNames(context);
    assertPluginContributionGenerationActive(registry, record.plugin, record);
    for (const name of reserved) {
      names.add(name);
    }
  }
  return Object.freeze([...names]);
}

/** 逐项隔离插件诊断失败；一个目标抛错不能吞掉平台自检或其它插件的结果。 */
export async function materializePluginDiagnostics(
  registry: PluginContributionRegistry | undefined,
  context: {
    readonly runtime: ProcessContext;
    readonly userId: string;
    readonly workspaceId: string;
  },
  enabledPluginIds?: ReadonlySet<string>,
): Promise<readonly PluginDiagnosticResult[]> {
  const records = (registry?.list('diagnostic') ?? []).filter(
    (record) => enabledPluginIds === undefined || enabledPluginIds.has(record.plugin.id),
  );
  return Object.freeze(
    await Promise.all(
      records.map(async (record) => {
        const value = objectOf(record.value) as PluginDiagnosticContribution | undefined;
        if (typeof value?.probe !== 'function') {
          return {
            title: record.id,
            status: 'failed' as const,
            detail: '插件诊断贡献缺少 probe 实现。',
          };
        }
        try {
          assertPluginContributionGenerationActive(registry, record.plugin, record);
          const result = await value.probe(context);
          assertPluginContributionGenerationActive(registry, record.plugin, record);
          return result;
        } catch (error: unknown) {
          return {
            title: record.id,
            status: 'failed' as const,
            detail: error instanceof Error ? error.message : String(error),
          };
        }
      }),
    ),
  );
}
