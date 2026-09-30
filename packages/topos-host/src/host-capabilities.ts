/** 插件 manifest 到桌面宿主能力状态的通用投影。 */
import type { ModelBindingSlot } from '@topos/core';
import type { ToposPluginManifest } from '@topos/plugin-contract';

import type { ToposHost } from './host.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';

/** 仍由宿主直接消费、并非插件能力开关的环境契约。 */
export const HOST_ENV_KEYS = {
  skillInstall: 'TOPOS_SKILL_INSTALL',
} as const;

export interface CapabilityBlock {
  readonly id: string;
  readonly packageName: string;
  readonly title: string;
  readonly description: string;
  readonly icon?: Readonly<Record<string, unknown>> | undefined;
  readonly activation: 'immediate' | 'next-run';
  readonly activationDescription?: string | undefined;
  readonly envKey?: string | undefined;
  readonly requires: readonly string[];
  readonly pinned?: string | undefined;
  readonly models?: readonly ModelBindingSlot[] | undefined;
}

export interface CapabilityState {
  readonly id: string;
  readonly packageName: string;
  readonly title: string;
  readonly description: string;
  readonly icon?: Readonly<Record<string, unknown>> | undefined;
  readonly activation: 'immediate' | 'next-run';
  readonly activationDescription?: string | undefined;
  readonly enabled: boolean;
  readonly selfEnabled: boolean;
  readonly requires: readonly string[];
  readonly pinned?: string | undefined;
  readonly lockedBy?: string | undefined;
  readonly blockedBy?: string | undefined;
  readonly needsConfig?: string | undefined;
  readonly models?: readonly CapabilityModelBinding[] | undefined;
}

export interface CapabilityModelBinding extends ModelBindingSlot {
  readonly profileId: string | null;
}

export interface CapabilityResolution {
  readonly blocks: readonly CapabilityBlock[];
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly disabled: ReadonlySet<string>;
  readonly modelBindings?: Readonly<Record<string, string>> | undefined;
}

function recordOf(value: unknown, name: string): Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError(`${name} 必须是对象。`);
  }
  return value as Readonly<Record<string, unknown>>;
}

function nonBlank(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`${name} 必须是非空字符串。`);
  }
  return value;
}

function modelSlotOf(value: unknown, pluginId: string): ModelBindingSlot {
  const slot = recordOf(value, `插件 ${pluginId} 的模型槽`);
  const requirements = recordOf(slot.requirements, `插件 ${pluginId} 的模型槽 requirements`);
  if (!Array.isArray(requirements.anyOf) || requirements.anyOf.length === 0) {
    throw new TypeError(`插件 ${pluginId} 的模型槽 requirements.anyOf 必须是非空数组。`);
  }
  return Object.freeze({
    key: nonBlank(slot.key, `插件 ${pluginId} 的模型槽 key`),
    label: nonBlank(slot.title, `插件 ${pluginId} 的模型槽 title`),
    requirements: requirements as unknown as ModelBindingSlot['requirements'],
    ...(slot.optional === true ? { optional: true } : {}),
    ...(slot.hint === undefined
      ? {}
      : { hint: nonBlank(slot.hint, `插件 ${pluginId} 的模型槽 hint`) }),
  });
}

function blockOf(
  manifest: ToposPluginManifest,
  capabilityKeyByPackage: ReadonlyMap<string, string>,
): CapabilityBlock {
  const capability = manifest.capability;
  const requires = capability.requires.map((packageName) => {
    const key = capabilityKeyByPackage.get(packageName);
    if (key === undefined) {
      throw new TypeError(`插件 ${manifest.id} 的运行依赖 ${packageName} 不在能力目录中。`);
    }
    return key;
  });
  const models = capability.modelSlots.map((slot) => modelSlotOf(slot, manifest.id));
  return Object.freeze({
    id: capability.key,
    packageName: manifest.id,
    title: capability.title,
    description: capability.description,
    activation: capability.activation ?? 'next-run',
    requires: Object.freeze(requires),
    ...(capability.icon === undefined ? {} : { icon: capability.icon }),
    ...(capability.activationDescription === undefined
      ? {}
      : { activationDescription: capability.activationDescription }),
    ...(capability.environmentKey === undefined ? {} : { envKey: capability.environmentKey }),
    ...(capability.pinnedReason === undefined ? {} : { pinned: capability.pinnedReason }),
    ...(models.length === 0 ? {} : { models: Object.freeze(models) }),
  });
}

function topologicalOrder(blocks: readonly CapabilityBlock[]): readonly CapabilityBlock[] {
  const remaining = new Map(blocks.map((block) => [block.id, block]));
  const ordered: CapabilityBlock[] = [];
  const emitted = new Set<string>();
  while (remaining.size > 0) {
    const ready = [...remaining.values()]
      .filter((block) => block.requires.every((required) => emitted.has(required)))
      .sort((left, right) => left.id.localeCompare(right.id));
    if (ready.length === 0) {
      throw new TypeError(`插件能力运行依赖存在环或缺失：${[...remaining.keys()].join('、')}。`);
    }
    for (const block of ready) {
      remaining.delete(block.id);
      emitted.add(block.id);
      ordered.push(block);
    }
  }
  return Object.freeze(ordered);
}

/** 不执行插件入口，只把权威 manifest 投影成宿主通用能力状态所需的最小形状。 */
export function capabilityBlocksFromManifests(
  manifests: readonly ToposPluginManifest[],
): readonly CapabilityBlock[] {
  const keys = new Map(manifests.map((manifest) => [manifest.id, manifest.capability.key]));
  if (keys.size !== manifests.length || new Set(keys.values()).size !== manifests.length) {
    throw new TypeError('插件能力包名或能力键重复。');
  }
  return topologicalOrder(manifests.map((manifest) => blockOf(manifest, keys)));
}

/** 当前宿主发行目录中的随仓插件能力；用户安装插件走独立授信生命周期。 */
export function capabilityBlocksOf(host: ToposHost): readonly CapabilityBlock[] {
  return capabilityBlocksFromManifests(
    pluginCatalogOf(host)
      .filter((entry) => entry.source === 'bundled')
      .map((entry) => entry.manifest),
  );
}

export function capabilityEnabled(
  env: Readonly<Record<string, string | undefined>>,
  key: string,
): boolean {
  const raw = env[key];
  if (raw === undefined) {
    return true;
  }
  const normalized = raw.trim().toLowerCase();
  return !['0', 'false', 'off', ''].includes(normalized);
}

function modelStateOf(
  block: CapabilityBlock,
  bindings: Readonly<Record<string, string>>,
): { readonly models?: readonly CapabilityModelBinding[]; readonly missing: boolean } {
  if (block.models === undefined || block.models.length === 0) {
    return { missing: false };
  }
  const models = block.models.map((slot) => ({ ...slot, profileId: bindings[slot.key] ?? null }));
  return {
    models,
    missing: models.some((model) => model.optional !== true && model.profileId === null),
  };
}

function needsConfigTextOf(models: readonly CapabilityModelBinding[]): string {
  const names = models
    .filter((model) => model.profileId === null)
    .map((model) => `「${model.label}」`)
    .join('、');
  return `尚未指定${names}，相应功能不会出现。请在本卡片中选择一个模型档案；若没有可选项，请先在「设置 → 模型」中添加。`;
}

function selfEnabledOf(
  block: CapabilityBlock,
  envSet: boolean,
  input: CapabilityResolution,
): boolean {
  if (block.pinned !== undefined) {
    return true;
  }
  if (envSet && block.envKey !== undefined) {
    return capabilityEnabled(input.env, block.envKey);
  }
  return !input.disabled.has(block.id);
}

export function capabilityStatesOf(input: CapabilityResolution): readonly CapabilityState[] {
  const enabled = new Set<string>();
  const states: CapabilityState[] = [];
  for (const block of input.blocks) {
    const locked = block.envKey === undefined ? undefined : input.env[block.envKey];
    const selfEnabled = selfEnabledOf(block, locked !== undefined, input);
    const blockedBy = block.requires.find((required) => !enabled.has(required));
    const model = modelStateOf(block, input.modelBindings ?? {});
    const on = selfEnabled && blockedBy === undefined;
    if (on) {
      enabled.add(block.id);
    }
    states.push(
      Object.freeze({
        id: block.id,
        packageName: block.packageName,
        title: block.title,
        description: block.description,
        activation: block.activation,
        enabled: on,
        selfEnabled,
        requires: block.requires,
        ...(block.icon === undefined ? {} : { icon: block.icon }),
        ...(block.activationDescription === undefined
          ? {}
          : { activationDescription: block.activationDescription }),
        ...(block.pinned === undefined ? {} : { pinned: block.pinned }),
        ...(locked === undefined || block.envKey === undefined ? {} : { lockedBy: block.envKey }),
        ...(blockedBy === undefined || !selfEnabled ? {} : { blockedBy }),
        ...(model.models === undefined ? {} : { models: model.models }),
        ...(on && model.missing && model.models !== undefined
          ? { needsConfig: needsConfigTextOf(model.models) }
          : {}),
      }),
    );
  }
  return Object.freeze(states);
}

export function capabilityEnabledSet(input: CapabilityResolution): ReadonlySet<string> {
  return new Set(
    capabilityStatesOf(input)
      .filter((state) => state.enabled)
      .map((state) => state.id),
  );
}

export function enabledModelBindingKeys(
  blocks: readonly CapabilityBlock[],
  enabled: ReadonlySet<string>,
): ReadonlySet<string> {
  return new Set(
    blocks
      .filter((block) => enabled.has(block.id))
      .flatMap((block) => block.models?.map((model) => model.key) ?? []),
  );
}
