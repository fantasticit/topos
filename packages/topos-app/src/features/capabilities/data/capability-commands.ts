/**
 * **能力块**那一半（`capability.*`），与内核级插件那一半（`kernel-plugin-commands.ts`）分开。
 *
 * 两者在界面上都叫"插件"，同进程、同信任级，但那两下**不是同一种动作**：
 *
 * |          | 能力块                          | 内核级插件                     |
 * | -------- | ------------------------------- | ------------------------------ |
 * | 装载     | 编译期链接，组合根装配          | 运行时从 `<home>/plugins/` 发现 |
 * | 缺省     | **全开**（黑名单）              | **不加载**（没批过就不装）      |
 * | 那一下   | 可来回拨的偏好，下次运行生效    | **不可逆的授信**，当场 `import` |
 * | 收得回吗 | 拨回来就是                      | 收不回（ESM 没有卸载，要重启）  |
 * | 点之前   | 没有可审计的对象——它就是 core  | 必须先看它声明要注册什么        |
 *
 * 合成一份表、一条 RPC 的后果是用户用对待前者的随意去点后者。
 */
import {
  type CapabilityModelBinding,
  type CapabilityRow,
} from '@/platform/host/contracts/capability-listings.js';
import type { HostBridge } from '../../../platform/host/host-bridge.js';

/** 进程级的能力块表。**宿主不认这两条方法时给空表**，代价至多是那一栏为空。 */
export async function loadCapabilities(bridge: HostBridge): Promise<CapabilityRow[]> {
  return capabilityRowsOf(await bridge.call('capability.list').catch(() => []));
}

/**
 * 拨一块。
 *
 * **回执是整张表**，因为拨一块会带着别的块一起变（工作项是三块的地基）。
 * 拨不动时（钉死的、被环境变量锁住的、不认识的标识）宿主抛错，这里给 `undefined`
 * ——界面据此不刷新，用户看到的仍是改之前那份真实状态。
 */
export async function setCapabilityEnabled(
  bridge: HostBridge,
  id: string,
  enabled: boolean,
): Promise<CapabilityRow[] | undefined> {
  const raw = await bridge.call('capability.set', { id, enabled }).catch(() => undefined);
  return raw === undefined ? undefined : capabilityRowsOf(raw);
}

/**
 * 线上那张表。**缺字段的那一行不该把整张表拖垮**：老宿主不回 `capability.*` 时
 * 这里就是空表，而不是一次崩溃。
 */
export function capabilityRowsOf(value: unknown): CapabilityRow[] {
  return (Array.isArray(value) ? value : []).flatMap((row) => {
    if (typeof row !== 'object' || row === null) {
      return [];
    }
    const item = row as Record<string, unknown>;
    if (typeof item.id !== 'string') {
      return [];
    }
    return [
      {
        id: item.id,
        packageName:
          typeof item.packageName === 'string' ? item.packageName : `@topos/plugin-${item.id}`,
        enabled: item.enabled === true,
        // 缺省按"自己那一档是开的"：老宿主不回它时，界面不该把一行开着的能力
        // 画成"用户自己关掉的"。
        selfEnabled: item.selfEnabled !== false,
        ...(typeof item.title === 'string' ? { title: item.title } : {}),
        ...(typeof item.description === 'string' ? { description: item.description } : {}),
        ...(item.activation === 'immediate' || item.activation === 'next-run'
          ? { activation: item.activation }
          : {}),
        ...(iconOf(item.icon) === undefined ? {} : { icon: iconOf(item.icon) }),
        ...(typeof item.activationDescription === 'string'
          ? { activationDescription: item.activationDescription }
          : {}),
        ...(typeof item.pinned === 'string' ? { pinned: item.pinned } : {}),
        ...(typeof item.lockedBy === 'string' ? { lockedBy: item.lockedBy } : {}),
        ...(typeof item.blockedBy === 'string' ? { blockedBy: item.blockedBy } : {}),
        ...(typeof item.needsConfig === 'string' ? { needsConfig: item.needsConfig } : {}),
        ...(Array.isArray(item.models) ? { models: modelSlotsOf(item.models) } : {}),
      },
    ];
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
    if (
      item.purpose !== 'chat' &&
      item.purpose !== 'embedding' &&
      item.purpose !== 'rerank' &&
      item.purpose !== 'image-generation'
    ) {
      return [];
    }
    const modalities = (value: unknown) =>
      (Array.isArray(value) ? value : []).filter(
        (one): one is 'text' | 'image' | 'audio' | 'video' =>
          one === 'text' || one === 'image' || one === 'audio' || one === 'video',
      );
    const purpose = item.purpose as 'chat' | 'embedding' | 'rerank' | 'image-generation';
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

/**
 * 给一块能力指派（或取消指派）模型档案。
 *
 * **回执是整张表**，理由与 `setCapabilityEnabled` 逐字相同：这一下会改变某一行的
 * 「还差一件配置」。失败给 `undefined`——界面据此不刷新，用户看到的仍是改之前那份
 * 真实状态，而不是一份编出来的。
 */
export async function setCapabilityModel(
  bridge: HostBridge,
  id: string,
  key: string,
  profileId: string | null,
): Promise<CapabilityRow[] | undefined> {
  const raw = await bridge
    .call('capability.set-model', {
      id,
      key,
      ...(profileId === null ? {} : { profileId }),
    })
    .catch(() => undefined);
  return raw === undefined ? undefined : capabilityRowsOf(raw);
}
