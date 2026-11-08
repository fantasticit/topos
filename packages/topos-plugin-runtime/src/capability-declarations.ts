/**
 * 目录装载期对清单 `capability` 栏的校验：模型槽形状与跨插件的身份唯一性。
 *
 * 放在装载期而不是读表时：读表时才发现的话，一个插件写错一格就会让整张插件表（`plugin.list`）
 * 失败；装载期拒绝则只有这一个插件按既有失败态缺席，其余照常（D1 增量审查）。
 */
import type { ToposPluginManifest } from '@topos/plugin-contract';

function recordOf(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

function nonBlank(value: unknown): boolean {
  return typeof value === 'string' && value.trim() !== '';
}

function slotIssueOf(value: unknown, index: number): string | undefined {
  const slot = recordOf(value);
  const anyOf = recordOf(slot?.requirements)?.anyOf;
  if (slot === undefined) {
    return `模型槽 ${String(index)} 必须是对象。`;
  }
  if (!nonBlank(slot.key) || !nonBlank(slot.title)) {
    return `模型槽 ${String(index)} 的 key 与 title 必须是非空字符串。`;
  }
  if (slot.hint !== undefined && !nonBlank(slot.hint)) {
    return `模型槽 ${String(slot.key)} 的 hint 若声明必须是非空字符串。`;
  }
  if (!Array.isArray(anyOf) || anyOf.length === 0) {
    return `模型槽 ${String(slot.key)} 的 requirements.anyOf 必须是非空数组。`;
  }
  return undefined;
}

/** 这份清单的模型槽有没有不合法的那一格；合法即 `undefined`。 */
export function pluginModelSlotIssueOf(manifest: ToposPluginManifest): string | undefined {
  for (const [index, slot] of manifest.capability.modelSlots.entries()) {
    const issue = slotIssueOf(slot, index);
    if (issue !== undefined) {
      return issue;
    }
  }
  return undefined;
}

function modelSlotIdentitiesOf(manifest: ToposPluginManifest): readonly string[] {
  return manifest.capability.modelSlots.flatMap((slot) => {
    const key = recordOf(slot)?.key;
    return typeof key === 'string' ? [`模型槽键 ${key}`] : [];
  });
}

/**
 * 能力键与环境键在目录内必须各自唯一：键是落盘偏好与 `capabilities.isEnabled` 的寻址，环境键是部署方
 * 开关；两个插件共用一个，拨一个就同时拨了两个。冲突的插件**一并**拒绝，不按目录顺序择一。
 */
export function duplicateCapabilityIdentities(
  manifests: readonly ToposPluginManifest[],
  includeModelSlots = false,
): ReadonlyMap<string, string> {
  const owners = new Map<string, string[]>();
  for (const manifest of manifests) {
    const { key, environmentKey } = manifest.capability;
    for (const identity of [
      `能力键 ${key}`,
      ...(environmentKey === undefined ? [] : [`环境键 ${environmentKey}`]),
      ...(includeModelSlots ? modelSlotIdentitiesOf(manifest) : []),
    ]) {
      owners.set(identity, [...(owners.get(identity) ?? []), manifest.id]);
    }
  }
  const issues = new Map<string, string>();
  for (const [identity, ids] of owners) {
    const distinct = [...new Set(ids)];
    if (distinct.length > 1) {
      for (const id of distinct) {
        issues.set(id, `${identity} 同时由 ${distinct.join('、')} 声明。`);
      }
    }
  }
  return issues;
}
