import type { ProcessContext, SessionContext, ToolExtension, WorkspaceContext } from '@topos/core';
import type { AgentExtension, RunInterceptor } from '@topos/core/extension';
import { PLUGIN_EXTENSION_SLOTS_CONFIG_KEY } from '@topos/plugin-node-api';
import type {
  AgentExtensionContribution,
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
  RunInterceptorContribution,
  ToolExtensionContribution,
} from '@topos/plugin-node-api';

import type { PluginContributionRegistry } from './contribution-registry.js';

interface ManifestToolDescriptor {
  readonly id: string;
  readonly title?: string | undefined;
  readonly icon?: { readonly kind: 'symbol'; readonly name: string } | undefined;
  readonly presentation?:
    { readonly kind: 'descriptor'; readonly version: 1; readonly tone: string } | undefined;
}

function manifestPresentationOf(manifest: ManifestToolDescriptor | undefined) {
  return manifest?.title === undefined ||
    manifest.icon === undefined ||
    manifest.presentation === undefined
    ? undefined
    : {
        title: manifest.title,
        icon: manifest.icon.name,
        tone: manifest.presentation.tone,
      };
}

function descriptorMatches(
  runtime: { readonly title: string; readonly icon: string; readonly tone: string },
  manifest: { readonly title: string; readonly icon: string; readonly tone: string },
): boolean {
  return (
    runtime.title === manifest.title &&
    runtime.icon === manifest.icon &&
    runtime.tone === manifest.tone
  );
}

export interface MaterializedAgentContributions {
  readonly catalogActive: boolean;
  readonly toolExtensions: readonly ToolExtension[];
  readonly agentExtensions: readonly AgentExtension[];
  readonly runInterceptors: readonly RunInterceptor[];
}

export interface MaterializedPluginRunContributions {
  readonly extensions: Readonly<Record<string, unknown>>;
  readonly promptVars: Readonly<Record<string, string>>;
  readonly optionalExpertToolNames: readonly string[];
}

export interface ActivePluginRunContributions {
  readonly config: PluginRunAttachmentContext['config'];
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
    for (const [field, resolved] of Object.entries(await value.project(expertPackage))) {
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
    text = await entry.value.transform(context, text);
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
): Promise<MaterializedPluginRunContributions> {
  const extensions: Record<string, unknown> = {};
  const promptVars: Record<string, string> = {};
  const optionalExpertToolNames: string[] = [];
  const extensionOwners = new Map<string, string>();
  const promptVarOwners = new Map<string, string>();
  const records = (registry?.list('run') ?? []).filter(
    (record) => enabledPluginIds === undefined || enabledPluginIds.has(record.plugin.id),
  );
  for (const record of records) {
    const value = objectOf(record.value) as PluginRunContribution | undefined;
    if (typeof value?.materialize !== 'function') {
      continue;
    }
    const resolved = await value.materialize(context);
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
    optionalExpertToolNames.push(...(resolved.optionalExpertToolNames ?? []));
  }
  return Object.freeze({
    extensions: Object.freeze(extensions),
    promptVars: Object.freeze(promptVars),
    optionalExpertToolNames: unique(optionalExpertToolNames),
  });
}

/** 运行附件顺序应用、逆序释放；任一附件装配失败时先回滚已经打开的前置附件。 */
export async function activatePluginRunContributions(
  registry: PluginContributionRegistry | undefined,
  context: PluginRunAttachmentContext,
  enabledPluginIds?: ReadonlySet<string>,
): Promise<ActivePluginRunContributions> {
  let config = bindRunExtensionSlots(context.config, context.extensionSlots);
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
      const attachment = await contribution.attach({ ...context, config });
      attachments.push(attachment);
      assertRunExtensionSlotsPreserved(attachment.config, context.extensionSlots, record.plugin.id);
      config = attachment.config;
    }
  } catch (error) {
    const rollbackErrors = await closeAttachmentErrors(attachments);
    if (rollbackErrors.length > 0) {
      throw new AggregateError(
        [error, ...rollbackErrors],
        `插件运行附件装配失败，且回滚期间发生 ${String(rollbackErrors.length)} 个错误。`,
        { cause: error },
      );
    }
    throw error;
  }
  let closed = false;
  return Object.freeze({
    config,
    async close(): Promise<void> {
      if (closed) {
        return;
      }
      closed = true;
      await closeAttachments(attachments);
    },
  });
}

/** 先完成无交互的轻量规划，再由组合根决定是否把等待任务放到运行预算之外。 */
export async function planPluginRunPreparations(
  registry: PluginContributionRegistry | undefined,
  context: PluginRunPreparationContext,
  enabledPluginIds?: ReadonlySet<string>,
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
    const preparation = await contribution.prepare(context);
    if (preparation !== undefined) {
      preparations.push(preparation);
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

async function closeAttachments(attachments: readonly PluginRunAttachment[]): Promise<void> {
  const errors = await closeAttachmentErrors(attachments);
  if (errors.length > 0) {
    throw new AggregateError(errors, `插件运行附件释放失败：${String(errors.length)} 项。`);
  }
}

async function closeAttachmentErrors(
  attachments: readonly PluginRunAttachment[],
): Promise<readonly unknown[]> {
  const errors: unknown[] = [];
  for (const attachment of [...attachments].reverse()) {
    try {
      await attachment.close();
    } catch (error) {
      errors.push(error);
    }
  }
  return errors;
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
    const resolved = await value.vars({ workspace });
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
    for (const name of await value.reservedCommandNames({ workspace })) {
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
    for (const name of await value.reservedProcessCommandNames(context)) {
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
          return await value.probe(context);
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

export function materializeAgentContributions(
  registry: PluginContributionRegistry | undefined,
  enabledPluginIds?: ReadonlySet<string>,
  disabledContributionKeys?: ReadonlySet<string>,
): MaterializedAgentContributions {
  if (registry === undefined) {
    return Object.freeze({
      catalogActive: false,
      toolExtensions: [],
      agentExtensions: [],
      runInterceptors: [],
    });
  }
  const records = registry
    .list()
    .filter((record) => enabledPluginIds === undefined || enabledPluginIds.has(record.plugin.id))
    .filter(
      (record) =>
        disabledContributionKeys === undefined ||
        !disabledContributionKeys.has(`${record.kind}:${record.id}`),
    );
  const values = records.map((record) => objectOf(record.value));
  const ownedToolExtensions = new Map<
    ToolExtensionContribution['toolExtension'],
    {
      readonly owner: string;
      readonly declarations: Map<string, ManifestToolDescriptor | undefined>;
    }
  >();
  for (const record of records) {
    const extension = (objectOf(record.value) as ToolExtensionContribution | undefined)
      ?.toolExtension;
    if (record.kind !== 'tool' || typeof extension !== 'function') {
      continue;
    }
    const known = ownedToolExtensions.get(extension);
    if (known !== undefined && known.owner !== record.plugin.id) {
      throw new Error('同一工具扩展不能由多个插件共同注册。');
    }
    const manifestDeclaration = record.declaration as ManifestToolDescriptor | undefined;
    known?.declarations.set(record.id, manifestDeclaration);
    if (known === undefined) {
      ownedToolExtensions.set(extension, {
        owner: record.plugin.id,
        declarations: new Map([[record.id, manifestDeclaration]]),
      });
    }
  }
  return Object.freeze({
    // 贡献表是否存在与它当前是否有条目是两件事。空表代表组合根已经明确加载了
    // “零插件”目录；若按条目数判断，会误走旧静态装配，把所有内置插件重新装回来。
    catalogActive: true,
    toolExtensions: [...ownedToolExtensions].map(
      ([extension, declaration]) =>
        (context: Parameters<ToolExtension>[0]) =>
          extension(context).map((tool) => {
            if (!declaration.declarations.has(tool.name)) {
              throw new Error(
                `插件 ${declaration.owner} 注册了未在 manifest 对账的工具 ${tool.name}。`,
              );
            }
            const manifest = declaration.declarations.get(tool.name);
            const presentation = manifestPresentationOf(manifest);
            if (
              presentation !== undefined &&
              tool.uiPresentation !== undefined &&
              !descriptorMatches(tool.uiPresentation, presentation)
            ) {
              throw new Error(
                `PLUGIN_TOOL_DESCRIPTOR_MISMATCH：插件 ${declaration.owner} 的工具 ${tool.name} 运行时展示描述与 manifest 不一致。`,
              );
            }
            return Object.freeze({
              ...tool,
              owner: declaration.owner,
              ...(presentation === undefined ? {} : { uiPresentation: presentation }),
            });
          }),
    ),
    agentExtensions: unique(
      values.flatMap((value) => {
        const extension = value?.agentExtension as AgentExtensionContribution['agentExtension'];
        return typeof extension === 'function' ? [extension] : [];
      }),
    ),
    runInterceptors: unique(
      values.flatMap((value) => {
        const interceptor = value?.runInterceptor as
          RunInterceptorContribution['runInterceptor'] | undefined;
        return interceptor === undefined ? [] : [interceptor];
      }),
    ),
  });
}
