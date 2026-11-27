import type {
  CapabilityModelBinding,
  CapabilityRow,
} from '@/platform/host/contracts/capability-listings.js';
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * `plugin.list` 那张表投影成开关行。**缺字段的那一行不该把整张表拖垮**：没有启用栏或缺标识的
 * 行挑掉。`blockedBy` 在线上是插件 id，这里换成那一行的能力键，与 `id` 同一个键空间。
 */
export function capabilityRowsOf(value: unknown): CapabilityRow[] {
  const rows = (Array.isArray(value) ? value : []).flatMap((row) => {
    const item = recordOf(row);
    const capability = recordOf(item?.capability);
    const enablement = recordOf(item?.enablement);
    if (
      item === undefined ||
      typeof item.id !== 'string' ||
      typeof capability?.key !== 'string' ||
      enablement === undefined
    ) {
      return [];
    }
    return [{ pluginId: item.id, key: capability.key, capability, enablement }];
  });
  const keyOf = new Map(rows.map((row) => [row.pluginId, row.key]));
  return rows.map(({ pluginId, key, capability, enablement: item }) => {
    const blockedBy =
      typeof item.blockedBy === 'string'
        ? (keyOf.get(item.blockedBy) ?? item.blockedBy)
        : undefined;
    return {
      id: key,
      packageName: pluginId,
      enabled: item.enabled === true,
      // 缺省按"自己那一档是开的"：不该把一行开着的插件画成"用户自己关掉的"。
      selfEnabled: item.selfEnabled !== false,
      ...(typeof capability.title === 'string' ? { title: capability.title } : {}),
      ...(typeof capability.description === 'string'
        ? { description: capability.description }
        : {}),
      ...(item.activation === 'immediate' || item.activation === 'next-run'
        ? { activation: item.activation }
        : {}),
      ...(iconOf(capability.icon) === undefined ? {} : { icon: iconOf(capability.icon) }),
      ...(typeof item.activationDescription === 'string'
        ? { activationDescription: item.activationDescription }
        : {}),
      ...(typeof item.pinned === 'string' ? { pinned: item.pinned } : {}),
      ...(typeof item.lockedBy === 'string' ? { lockedBy: item.lockedBy } : {}),
      ...(blockedBy === undefined ? {} : { blockedBy }),
      ...(Array.isArray(item.requiredBy) && item.requiredBy.length > 0
        ? {
            requiredBy: item.requiredBy.filter((one): one is string => typeof one === 'string'),
          }
        : {}),
      ...(typeof item.needsConfig === 'string' ? { needsConfig: item.needsConfig } : {}),
      ...(Array.isArray(item.models) ? { models: modelSlotsOf(item.models) } : {}),
    };
  });
}

function iconOf(value: unknown): CapabilityRow['icon'] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  const icon = value as Record<string, unknown>;
  if (typeof icon.kind !== 'string') {
    return undefined;
  }
  return {
    kind: icon.kind,
    ...(typeof icon.name === 'string' ? { name: icon.name } : {}),
    ...(typeof icon.path === 'string' ? { path: icon.path } : {}),
  };
}

/**
 * 这一块声明的模型槽。**老宿主不回它时就是没有**，卡片上少一个下拉而已——
 * 摆一个填不进去的下拉比不摆更糟。
 *
 * 与 `capabilityRowsOf` 同一条纪律：**缺字段的那一格挑掉，不让它把整张表拖垮**。
 */
function modelSlotsOf(raw: readonly unknown[]): CapabilityModelBinding[] {
  return raw.flatMap((one) => {
    if (typeof one !== 'object' || one === null) {
      return [];
    }
    const slot = one as Record<string, unknown>;
    const requirements = requirementsOf(slot.requirements);
    if (
      typeof slot.key !== 'string' ||
      typeof slot.label !== 'string' ||
      requirements === undefined
    ) {
      return [];
    }
    return [
      {
        key: slot.key,
        label: slot.label,
        ...(typeof slot.hint === 'string' ? { hint: slot.hint } : {}),
        requirements,
        profileId: typeof slot.profileId === 'string' ? slot.profileId : null,
      },
    ];
  });
}

function requirementsOf(raw: unknown): CapabilityModelBinding['requirements'] | undefined {
  if (typeof raw !== 'object' || raw === null) {
    return undefined;
  }
  const anyOf = (raw as { anyOf?: unknown }).anyOf;
  if (!Array.isArray(anyOf) || anyOf.length === 0) {
    return undefined;
  }
  const requirements = anyOf.flatMap((entry) => {
    if (typeof entry !== 'object' || entry === null) {
      return [];
    }
    const item = entry as Record<string, unknown>;
    if (typeof item.purpose !== 'string' || item.purpose.trim() === '') {
      return [];
    }
    const modalities = (value: unknown) =>
      (Array.isArray(value) ? value : []).filter(
        (one): one is 'text' | 'image' | 'audio' | 'video' =>
          one === 'text' || one === 'image' || one === 'audio' || one === 'video',
      );
    const purpose = item.purpose;
    return [
      {
        purpose,
        ...(item.inputModalities === undefined
          ? {}
          : { inputModalities: modalities(item.inputModalities) }),
        ...(item.outputModalities === undefined
          ? {}
          : { outputModalities: modalities(item.outputModalities) }),
      },
    ];
  });
  return requirements.length === anyOf.length ? { anyOf: requirements } : undefined;
}
