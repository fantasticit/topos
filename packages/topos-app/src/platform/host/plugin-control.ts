import type { HostBridge } from './host-bridge.js';

type ControlBridge = Pick<HostBridge, 'call'>;

const owners = new WeakMap<ControlBridge, Map<string, string>>();

function recordOf(value: unknown): Readonly<Record<string, unknown>> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : null;
}

function declaredOwners(value: unknown, method: string): string[] {
  return (Array.isArray(value) ? value : []).flatMap((candidate) => {
    const row = recordOf(candidate);
    const controls = Array.isArray(row?.controls) ? row.controls : [];
    return typeof row?.id === 'string' && controls.includes(method) ? [row.id] : [];
  });
}

async function ownerOf(bridge: ControlBridge, method: string): Promise<string> {
  const cached = owners.get(bridge)?.get(method);
  if (cached !== undefined) {
    return cached;
  }
  const matches = declaredOwners(await bridge.call('plugin.list'), method);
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
  const byMethod = owners.get(bridge) ?? new Map<string, string>();
  byMethod.set(method, pluginId);
  owners.set(bridge, byMethod);
  return pluginId;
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
