/**
 * 插件管理面的启用与模型指派：`plugin.list` 的每一行带上「开不开、为什么」，
 * `plugin.set-enabled` 拨一下，`plugin.set-model` 给插件声明的模型槽指派档案。
 *
 * ## 回执给整张表
 *
 * 拨一个会带着别的一起变（一个插件可以是另外几个的运行期依赖）。只回被点的那一行，界面上
 * 另外几行要等到下一次刷新才跟上，而在那之前用户看到的是一份自相矛盾的表。
 *
 * ## 判定一个字都不在这里
 *
 * 谁压过谁、谁带着谁一起关，唯一的答案是 `@topos/plugin-runtime` 的 `resolvePluginEnablement`；
 * 落盘在 `capability-state.ts`。本模块只把两者接起来，并把「拨不动」翻成一条**说得出理由**
 * 的错误——静默无视的形态是用户点一下、开关弹回去、没有任何地方说为什么。
 */
import {
  boundModelProfile,
  selectModelBinding,
  type ModelBindingSlot,
  type ModelProfileDoc,
} from '@topos/core';
import type { ToposPluginManifest } from '@topos/plugin-contract';
import type {
  PluginEnablementState,
  PluginRuntimeCatalogEntry,
  PluginRuntimeHost,
} from '@topos/plugin-runtime';

import { readDisabledCapabilities, writeDisabledCapabilities } from './capability-state.js';
import { pluginEnablementFrom } from './enabled-plugin-set.js';
import { HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { requiredString } from './json-rpc.js';
import { mutateModelDoc, readModelDoc } from './model-doc.js';
import {
  listPluginCatalog,
  pluginCatalogOf,
  setCatalogPluginsEnabled,
  type PluginCatalogRow,
} from './plugin-catalog-rpc.js';
import { modelSlotsOfManifest } from './plugin-model-slots.js';
import { pluginReadinessTextOf } from './plugin-readiness.js';

/** 一格模型槽 + 现在指到哪个档案（`null` = 未指派或指派已不可用）。 */
export interface PluginModelBinding extends ModelBindingSlot {
  readonly profileId: string | null;
}

/** 目录行上的启用栏。 */
export interface PluginEnablementRow {
  readonly enabled: boolean;
  readonly selfEnabled: boolean;
  readonly activation: 'immediate' | 'next-run';
  readonly activationDescription?: string | undefined;
  readonly pinned?: string | undefined;
  readonly lockedBy?: string | undefined;
  /** 带着它一起关的运行期依赖（插件 id）。 */
  readonly blockedBy?: string | undefined;
  /** （传递地）把它当必需依赖的钉死插件 id；有值即固定启用、不可拨。 */
  readonly requiredBy?: readonly string[] | undefined;
  /** 开着，但还差一件配置（模型指派，或插件自报的就绪缺口），相应功能因此不会出现。 */
  readonly needsConfig?: string | undefined;
  readonly models?: readonly PluginModelBinding[] | undefined;
}

export type PluginListRow = PluginCatalogRow & { readonly enablement: PluginEnablementRow };

/**
 * **只把运行时可解析的模型指派算作已指派**：缺渠道或缺凭据的旧绑定视为未指派，不能让卡片
 * 显示「已配置」，却到第一次调用时才失败。
 */
function availableBindingsOf(doc: ModelProfileDoc): Readonly<Record<string, string>> {
  return Object.fromEntries(
    Object.entries(doc.bindings).filter(([key]) => boundModelProfile(doc, key) !== undefined),
  );
}

function needsConfigTextOf(models: readonly PluginModelBinding[]): string | undefined {
  const missing = models.filter((model) => model.optional !== true && model.profileId === null);
  if (missing.length === 0) {
    return undefined;
  }
  const names = models
    .filter((model) => model.profileId === null)
    .map((model) => `「${model.label}」`)
    .join('、');
  return `尚未指定${names}，相应功能不会出现。请进入「配置」选择模型；若没有可选项，请先在「设置 → 模型」中添加。`;
}

/** 两个来源各一句：模型指派在前（卡片上就能补），插件自报的在后。 */
function joinedNeedsConfig(...texts: readonly (string | undefined)[]): string | undefined {
  const present = texts.filter((text): text is string => text !== undefined);
  return present.length === 0 ? undefined : present.join('');
}

/**
 * 一行启用栏：判据结论 + 清单的生效时机 + 模型槽与「还差一件配置」。纯函数。
 * `readiness` 是插件自报的那句话（{@link pluginReadinessTextOf}），只在启用时并进来。
 */
export function pluginEnablementRowOf(
  manifest: ToposPluginManifest,
  state: PluginEnablementState,
  availableBindings: Readonly<Record<string, string>>,
  readiness?: string,
): PluginEnablementRow {
  const { capability } = manifest;
  const models = modelSlotsOfManifest(manifest).map((slot) =>
    Object.freeze({ ...slot, profileId: availableBindings[slot.key] ?? null }),
  );
  const needsConfig = state.enabled
    ? joinedNeedsConfig(needsConfigTextOf(models), readiness)
    : undefined;
  return Object.freeze({
    enabled: state.enabled,
    selfEnabled: state.selfEnabled,
    activation: capability.activation ?? 'next-run',
    ...(capability.activationDescription === undefined
      ? {}
      : { activationDescription: capability.activationDescription }),
    ...(state.pinned === undefined ? {} : { pinned: state.pinned }),
    ...(state.lockedBy === undefined ? {} : { lockedBy: state.lockedBy }),
    ...(state.blockedBy === undefined ? {} : { blockedBy: state.blockedBy }),
    ...(state.requiredBy === undefined ? {} : { requiredBy: state.requiredBy }),
    ...(needsConfig === undefined ? {} : { needsConfig }),
    ...(models.length === 0 ? {} : { models: Object.freeze(models) }),
  });
}

const CLEANUP_RESTART_HINT = '插件未能完成清理。请重新启动应用，再尝试启用插件。';

/** 本地插件的运行状态与启停偏好不同步时，复用列表的处理提示。 */
function localRuntimeIssueOf(entry: PluginRuntimeCatalogEntry): string | undefined {
  if (entry.source !== 'local') {
    return undefined;
  }
  switch (entry.state) {
    case 'failed':
      return '插件未能加载。请检查插件包后重新启动应用。';
    case 'disabled-with-leaks':
      return CLEANUP_RESTART_HINT;
    case 'disabled':
      return '插件尚未启动。请确认所需插件已启用并正常运行。';
    case 'unavailable':
      return entry.code === 'PLUGIN_NATIVE_CAPABILITY_UNAVAILABLE'
        ? '此插件请求了本地插件不支持的能力。请调整插件包后重新启动应用。'
        : '插件当前不可用。请检查插件包及其依赖后重新启动应用。';
    case 'incompatible':
      return '插件与当前应用版本不兼容。请换用兼容的插件包后重新启动应用。';
    default:
      return undefined;
  }
}

/** `plugin.list`：目录行 + 每一行的启用状态与模型指派。 */
export async function listPluginRows(host: ToposHost): Promise<readonly PluginListRow[]> {
  const [disabled, doc] = await Promise.all([
    readDisabledCapabilities(host.process.docs),
    readModelDoc(host.process.docs),
  ]);
  const bindings = availableBindingsOf(doc);
  const { states } = pluginEnablementFrom(host, disabled);
  const rows = new Map(listPluginCatalog(host).map((row) => [row.id, row]));
  const entries = new Map(pluginCatalogOf(host).map((entry) => [entry.manifest.id, entry]));
  const readiness = new Map(
    await Promise.all(
      states
        .filter((state) => state.enabled)
        .map(async (state) => {
          const manifest = entries.get(state.pluginId)?.manifest;
          const text =
            manifest === undefined ? undefined : await pluginReadinessTextOf(host, manifest);
          return [state.pluginId, text] as const;
        }),
    ),
  );
  // 按判据的顺序发（依赖优先、同层按能力键）：地基排在依赖它的那几个前面，界面照这个顺序摆。
  return Object.freeze(
    states.flatMap((state) => {
      const row = rows.get(state.pluginId);
      const entry = entries.get(state.pluginId);
      return row === undefined || entry === undefined
        ? []
        : [
            Object.freeze({
              ...row,
              enablement: pluginEnablementRowOf(
                entry.manifest,
                state,
                bindings,
                localRuntimeIssueOf(entry) ?? readiness.get(state.pluginId),
              ),
            }),
          ];
    }),
  );
}

/** 宿主开放监听前、以及每次拨动之后，把同一份判定兑现到激活控制器与后台服务。 */
export async function refreshPluginBackgroundServices(
  host: ToposHost,
  request?: Parameters<PluginRuntimeHost['setEnabledPluginIds']>[1],
): Promise<void> {
  const disabled = await readDisabledCapabilities(host.process.docs);
  try {
    await setCatalogPluginsEnabled(host, pluginEnablementFrom(host, disabled).requested, request);
  } finally {
    // 即使有插件激活失败，已成功激活的后台服务仍要启动；运行集合按最新目录重算。
    const runnable = pluginEnablementFrom(host, disabled).runnable;
    // 先收窄启用集合，避免首次启动短暂拉起用户已停用的服务。
    await host.setPluginBackgroundServicesEnabled(runnable);
    host.startPluginBackgroundServices();
    // 启动可以是异步的；再次设置同一集合以等待所有启动尝试结算。
    await host.setPluginBackgroundServicesEnabled(runnable);
  }
}

function catalogEntryOf(host: ToposHost, pluginId: string): PluginRuntimeCatalogEntry {
  const entry = pluginCatalogOf(host).find((one) => one.manifest.id === pluginId);
  if (entry === undefined) {
    throw new HostError(
      'PLUGIN_NOT_FOUND',
      '当前版本中没有这个插件，无法更改它的设置。请刷新「插件」页后重试。',
      { rpcCode: -32602, details: { pluginId } },
    );
  }
  return entry;
}

function enabledParamOf(params: Record<string, unknown>): boolean {
  if (typeof params.enabled !== 'boolean') {
    throw new HostError('INVALID_PARAMS', 'enabled 必须是布尔值。', { rpcCode: -32602 });
  }
  return params.enabled;
}

/**
 * 拨不动的三种理由，按先后：钉死；被某个钉死插件（传递地）当作必需依赖（只在停用时）；部署环境
 * 变量锁定。钉死在前：钉死项的环境键不起作用（用户裁决 2026-10-11），拒绝理由只能是钉死。
 */
function assertSwitchable(
  host: ToposHost,
  manifest: ToposPluginManifest,
  enabled: boolean,
  requiredBy: readonly string[] | undefined,
): void {
  const { capability } = manifest;
  if (capability.pinnedReason !== undefined) {
    throw new HostError(
      'PLUGIN_PINNED',
      `「${capability.title}」是必备插件，无法停用：${capability.pinnedReason}`,
    );
  }
  const pinnedBy = enabled ? undefined : requiredBy?.[0];
  if (pinnedBy !== undefined) {
    const title =
      pluginCatalogOf(host).find((one) => one.manifest.id === pinnedBy)?.manifest.capability
        .title ?? pinnedBy;
    throw new HostError(
      'PLUGIN_REQUIRED_BY_PINNED',
      `「${capability.title}」是必备插件「${title}」运行所需的插件，无法停用。`,
      { details: { pluginId: manifest.id, requiredBy: pinnedBy } },
    );
  }
  const envKey = capability.environmentKey;
  if (envKey !== undefined && host.env[envKey] !== undefined) {
    throw new HostError(
      'PLUGIN_LOCKED',
      `「${capability.title}」由部署环境变量 ${envKey} 控制，无法在界面中更改。` +
        '如需更改，请修改该环境变量后重启应用。',
    );
  }
}

/** `plugin.set-enabled`：拨不动的说出理由（{@link assertSwitchable}），`enabled` 必须是布尔。 */
export async function setPluginEnabled(
  host: ToposHost,
  params: Record<string, unknown>,
): Promise<readonly PluginListRow[]> {
  const { manifest } = catalogEntryOf(host, requiredString(params, 'pluginId'));
  const enabled = enabledParamOf(params);
  const disabled = new Set(await readDisabledCapabilities(host.process.docs));
  const state = pluginEnablementFrom(host, disabled).states.find(
    (one) => one.pluginId === manifest.id,
  );
  assertSwitchable(host, manifest, enabled, state?.requiredBy);
  if (enabled) {
    disabled.delete(manifest.capability.key);
  } else {
    disabled.add(manifest.capability.key);
  }
  await writeDisabledCapabilities(host.process.docs, disabled);
  try {
    await refreshPluginBackgroundServices(host, { pluginId: manifest.id });
  } catch (error) {
    const entry = pluginCatalogOf(host).find((one) => one.manifest.id === manifest.id);
    if (entry?.source === 'local' && entry.state === 'disabled-with-leaks') {
      throw new HostError('PLUGIN_CLEANUP_PENDING', CLEANUP_RESTART_HINT, { cause: error });
    }
    throw error;
  }
  return listPluginRows(host);
}

/**
 * `plugin.set-model`：给插件声明的一格模型槽指派（或取消指派）档案。
 *
 * **键必须属于这个插件**：不校验的话任何客户端都能往绑定表里写任意键，脏键会一直留在
 * 用户的 `config.json` 里。`profileId` 不给即取消指派；指派一个不存在或不兼容的档案当场报错。
 * 指派模型不走启用那两道闸：钉死或被环境变量锁开的插件照样要配模型。
 */
export async function setPluginModel(
  host: ToposHost,
  params: Record<string, unknown>,
): Promise<readonly PluginListRow[]> {
  const { manifest } = catalogEntryOf(host, requiredString(params, 'pluginId'));
  const key = typeof params.key === 'string' ? params.key : '';
  const slot = modelSlotsOfManifest(manifest).find((candidate) => candidate.key === key);
  if (slot === undefined) {
    throw new HostError(
      'PLUGIN_MODEL_SLOT_NOT_FOUND',
      `「${manifest.capability.title}」没有这一项模型设置，无法保存。请将应用更新到最新版本后重试。`,
      { rpcCode: -32602, details: { key } },
    );
  }
  const profileId = typeof params.profileId === 'string' ? params.profileId : null;
  await mutateModelDoc(host.process.docs, (doc) => {
    const next = selectModelBinding(doc, key, profileId, slot.requirements);
    if (next === null) {
      throw new HostError(
        'MODEL_INCOMPATIBLE',
        '该模型不存在、尚未配置所需凭据，或用途与模态不满足此功能。请检查渠道认证设置，或选择其他兼容模型。',
        { rpcCode: -32602 },
      );
    }
    return { doc: next, result: undefined };
  });
  return listPluginRows(host);
}
