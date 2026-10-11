/**
 * 插件**这一轮开不开**的唯一判据（D1：从 Host 的能力块投影迁来，Host 与 CLI 两个组合根共用）。
 *
 * ## 四档，先到先得
 *
 * 1. **钉死**（`capability.pinnedReason`）：永远开启，环境变量与偏好都关不掉；
 * 2. **部署方环境变量**（manifest `capability.environmentKey`）：只对非钉死项生效，显式设置即锁定，界面拨不动；
 * 3. **用户偏好**（宿主落盘的显式选择，按能力键）；
 * 4. **清单缺省**（`capability.defaultEnabled`）。
 *
 * 钉死压过环境变量（用户裁决 2026-10-11，与桌面端此前行为一致）：钉死的插件是产品形态本身，
 * 部署方的环境键对它不起作用，因此也不报「由环境变量锁定」。
 *
 * ## 级联
 *
 * 运行期启用依赖（`capability.requires`）与必需依赖（`capability.dependencies` 中 `required: true`）
 * 是同一个依据（{@link requiredIdsOf}）：任一没开，这一个也不开，并说出被谁带着关
 * （`blockedBy`）。依赖不在目录里或成环时同样不开——宁可少装，不装一个缺地基的。
 * 零插件时结果为空，不依赖任何具体插件。
 */
import type { ToposPluginManifest } from '@topos/plugin-contract';

import { requiredPluginDependencyClosure } from './dependency-graph.js';

export interface PluginEnablementInput {
  /** 可由开关管理的插件清单（宿主决定哪些来源进入这张表）。 */
  readonly manifests: readonly ToposPluginManifest[];
  readonly environment: Readonly<Record<string, string | undefined>>;
  /** 用户的显式选择：能力键 → 开 / 关。缺席即按清单缺省。 */
  readonly preferences?: ReadonlyMap<string, boolean> | undefined;
  /** 已加载成功（active / degraded）的插件 id；缺省视为全部已加载。 */
  readonly loaded?: ReadonlySet<string> | undefined;
}

export interface PluginEnablementState {
  readonly pluginId: string;
  readonly key: string;
  /** 级联之后的结论。 */
  readonly enabled: boolean;
  /** 它自己那一档；与 `enabled` 不同时说明被依赖带着关了。 */
  readonly selfEnabled: boolean;
  /** 锁定它的环境变量名。 */
  readonly lockedBy?: string | undefined;
  /** 带着它一起关的运行期依赖（插件 id）。 */
  readonly blockedBy?: string | undefined;
  /** 不可停用的理由（清单原文）。 */
  readonly pinned?: string | undefined;
}

export interface PluginEnablement {
  /** 依赖优先、同层按能力键排序。 */
  readonly states: readonly PluginEnablementState[];
  /** 判定为开、且必需依赖闭合的插件 id——交给激活控制器。 */
  readonly requested: ReadonlySet<string>;
  /** 其中已加载成功、可进入后台服务与运行装配的插件 id。 */
  readonly runnable: ReadonlySet<string>;
}

/** 环境变量开关的解释：未设置为 `undefined`；`0` / `false` / `off` / 空串为关，其余为开。 */
export function environmentSwitchOf(raw: string | undefined): boolean | undefined {
  if (raw === undefined) {
    return undefined;
  }
  return !['0', 'false', 'off', ''].includes(raw.trim().toLowerCase());
}

/** 开这一个之前必须开着的那些插件 id：运行期依赖 ∪ 必需依赖。states、requested、排序同一个依据。 */
function requiredIdsOf(manifest: ToposPluginManifest): readonly string[] {
  return [
    ...new Set([
      ...manifest.capability.requires,
      ...manifest.capability.dependencies
        .filter((dependency) => dependency.required)
        .map((dependency) => dependency.id),
    ]),
  ];
}

/**
 * 谁因为这个插件被钉住：返回（传递地）把它当必需依赖的那个钉死插件 id，没有即 `undefined`。
 * 「钉死项永远开启」（用户裁决 2026-10-11）因此延伸到它的必需依赖——宿主据此拒绝用户关掉它们。
 */
export function pinnedDependentOf(
  manifests: readonly ToposPluginManifest[],
  pluginId: string,
): string | undefined {
  const byId = new Map(manifests.map((manifest) => [manifest.id, manifest]));
  for (const manifest of manifests) {
    if (manifest.capability.pinnedReason === undefined || manifest.id === pluginId) {
      continue;
    }
    const seen = new Set<string>();
    const pending = [...requiredIdsOf(manifest)];
    while (pending.length > 0) {
      const id = pending.pop() as string;
      if (id === pluginId) {
        return manifest.id;
      }
      const next = byId.get(id);
      if (next !== undefined && !seen.has(id)) {
        seen.add(id);
        pending.push(...requiredIdsOf(next));
      }
    }
  }
  return undefined;
}

function byKey(left: ToposPluginManifest, right: ToposPluginManifest): number {
  return left.capability.key.localeCompare(right.capability.key);
}

/** 依赖优先的稳定顺序；成环的那几个按键排在最后（判定时它们会因依赖未开而关）。 */
function dependencyOrder(manifests: readonly ToposPluginManifest[]): ToposPluginManifest[] {
  const known = new Set(manifests.map((manifest) => manifest.id));
  const remaining = new Map(manifests.map((manifest) => [manifest.id, manifest]));
  const emitted = new Set<string>();
  const ordered: ToposPluginManifest[] = [];
  while (remaining.size > 0) {
    const ready = [...remaining.values()]
      .filter((manifest) =>
        requiredIdsOf(manifest).every((id) => emitted.has(id) || !known.has(id)),
      )
      .sort(byKey);
    if (ready.length === 0) {
      ordered.push(...[...remaining.values()].sort(byKey));
      break;
    }
    for (const manifest of ready) {
      remaining.delete(manifest.id);
      emitted.add(manifest.id);
      ordered.push(manifest);
    }
  }
  return ordered;
}

function selfEnabledOf(
  manifest: ToposPluginManifest,
  input: PluginEnablementInput,
  locked: boolean | undefined,
): boolean {
  if (manifest.capability.pinnedReason !== undefined) {
    return true;
  }
  if (locked !== undefined) {
    return locked;
  }
  return input.preferences?.get(manifest.capability.key) ?? manifest.capability.defaultEnabled;
}

function stateOf(
  manifest: ToposPluginManifest,
  input: PluginEnablementInput,
  enabled: ReadonlySet<string>,
): PluginEnablementState {
  const { capability } = manifest;
  const envKey = capability.environmentKey;
  const locked =
    envKey === undefined || capability.pinnedReason !== undefined
      ? undefined
      : environmentSwitchOf(input.environment[envKey]);
  const selfEnabled = selfEnabledOf(manifest, input, locked);
  const blockedBy = requiredIdsOf(manifest).find((id) => !enabled.has(id));
  return Object.freeze({
    pluginId: manifest.id,
    key: capability.key,
    enabled: selfEnabled && blockedBy === undefined,
    selfEnabled,
    ...(locked === undefined ? {} : { lockedBy: envKey }),
    ...(blockedBy === undefined || !selfEnabled ? {} : { blockedBy }),
    ...(capability.pinnedReason === undefined ? {} : { pinned: capability.pinnedReason }),
  });
}

/** 一份清单 + 环境 + 偏好 → 每个插件开不开、为什么，以及交给生命周期的两个集合。 */
export function resolvePluginEnablement(input: PluginEnablementInput): PluginEnablement {
  const enabled = new Set<string>();
  const states = dependencyOrder(input.manifests).map((manifest) => {
    const state = stateOf(manifest, input, enabled);
    if (state.enabled) {
      enabled.add(state.pluginId);
    }
    return state;
  });
  const requested = requiredPluginDependencyClosure(input.manifests, enabled);
  const loaded = input.loaded;
  const runnable =
    loaded === undefined
      ? requested
      : requiredPluginDependencyClosure(
          input.manifests,
          new Set([...requested].filter((id) => loaded.has(id))),
        );
  return Object.freeze({ states: Object.freeze(states), requested, runnable });
}
