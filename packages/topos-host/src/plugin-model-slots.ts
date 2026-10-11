/**
 * 插件清单声明的模型槽（`capability.modelSlots`）到宿主模型绑定的通用投影。
 *
 * 模型文档的引用说明、兼容性清理与「插件」页的模型指派都从这里取同一份槽表，宿主不认识
 * 任何具体插件。
 */
import type { ModelBindingSlot } from '@topos/core';
import type { ToposPluginManifest } from '@topos/plugin-contract';

import type { ToposHost } from './host.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';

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

/** 一份清单声明的模型槽；形状不合法即抛（清单是插件作者的契约，不静默挑掉）。 */
export function modelSlotsOfManifest(manifest: ToposPluginManifest): readonly ModelBindingSlot[] {
  return Object.freeze(
    manifest.capability.modelSlots.map((slot) => modelSlotOf(slot, manifest.id)),
  );
}

/** 目录中全部插件声明的模型槽，平铺。 */
export function pluginModelSlots(host: ToposHost): readonly ModelBindingSlot[] {
  return Object.freeze(
    pluginCatalogOf(host).flatMap((entry) => modelSlotsOfManifest(entry.manifest)),
  );
}
