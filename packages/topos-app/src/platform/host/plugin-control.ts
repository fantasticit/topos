import type { HostBridge } from './host-bridge.js';

type ControlBridge = Pick<HostBridge, 'call'>;

const owners = new WeakMap<ControlBridge, Promise<Map<string, string[]>>>();

function recordOf(value: unknown): Readonly<Record<string, unknown>> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : null;
}

function indexOwners(value: unknown): Map<string, string[]> {
  const indexed = new Map<string, string[]>();
  for (const candidate of Array.isArray(value) ? value : []) {
    const row = recordOf(candidate);
    const controls = Array.isArray(row?.controls) ? row.controls : [];
    if (typeof row?.id !== 'string') {
      continue;
    }
    for (const method of controls) {
      if (typeof method !== 'string') {
        continue;
      }
      indexed.set(method, [...(indexed.get(method) ?? []), row.id]);
    }
  }
  return indexed;
}

function ownerIndexOf(bridge: ControlBridge): Promise<Map<string, string[]>> {
  const existing = owners.get(bridge);
  if (existing !== undefined) {
    return existing;
  }
  const pending = bridge.call('plugin.list').then(indexOwners);
  owners.set(bridge, pending);
  void pending.catch(() => {
    if (owners.get(bridge) === pending) {
      owners.delete(bridge);
    }
  });
  return pending;
}

async function ownerOf(bridge: ControlBridge, method: string): Promise<string> {
  const indexed = await ownerIndexOf(bridge);
  const matches = indexed.get(method) ?? [];
  if (matches.length !== 1) {
    throw new Error(
      matches.length === 0
        ? '提供该操作的插件当前不可用。请在插件页检查安装与启用状态。'
        : '有多个插件声明了同一操作，无法确定调用目标。请检查插件安装。',
    );
  }
  const pluginId = matches[0];
  if (pluginId === undefined) {
    throw new Error('提供该操作的插件当前不可用。请在插件页检查安装与启用状态。');
  }
  return pluginId;
}

/**
 * 声明了某个 control 的那个插件的标识（按 manifest 动态发现）。给某个插件写提交附注时用：
 * 附注按插件标识分发，而调用方不保存任何官方插件 id。
 */
export function pluginOwnerOf(bridge: ControlBridge, method: string): Promise<string> {
  return ownerOf(bridge, method);
}

/** 按 manifest 声明发现 control 所有者；调用方不保存任何官方插件 id。 */
export async function callPluginControl(
  bridge: ControlBridge,
  method: string,
  params?: Record<string, unknown>,
): Promise<unknown> {
  return bridge.call('plugin.call', {
    pluginId: await ownerOf(bridge, method),
    method,
    ...(params === undefined ? {} : { params }),
  });
}
