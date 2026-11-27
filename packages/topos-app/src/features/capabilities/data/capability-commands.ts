/**
 * 「插件」页内置插件一组的启用、停用与模型指派，走通用插件管理面：`plugin.list` 每一行的
 * `enablement` 栏、`plugin.set-enabled`、`plugin.set-model`（D1，旧的 `capability.*` 已退役）。
 *
 * 拨一下是一档可来回拨的偏好，多数在下一次运行时生效。
 */
import { type CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import { capabilityRowsOf } from '../model/capability-rows.js';
export { capabilityRowsOf } from '../model/capability-rows.js';
import type { HostBridge } from '../../../platform/host/host-bridge.js';

/** 进程级的插件开关表。**宿主不认这条方法时给空表**，代价至多是那一栏为空。 */
export async function loadCapabilities(bridge: HostBridge): Promise<CapabilityRow[]> {
  return capabilityRowsOf(await bridge.call('plugin.list').catch(() => []));
}

/**
 * 拨一个插件。
 *
 * **回执是整张表**，因为拨一个会带着依赖它的那几个一起变。拨不动时（钉死的、被必备插件依赖的、
 * 被环境变量锁住的、不认识的标识）宿主的拒绝**原样抛给调用方**，由它经错误提示通道说出宿主给的
 * 理由——吞成 `undefined` 的话，那句理由就丢了。
 */
export async function setCapabilityEnabled(
  bridge: HostBridge,
  pluginId: string,
  enabled: boolean,
): Promise<CapabilityRow[]> {
  return capabilityRowsOf(await bridge.call('plugin.set-enabled', { pluginId, enabled }));
}

/**
 * 给一个插件声明的模型槽指派（或取消指派）模型档案。
 *
 * **回执是整张表**，理由与 `setCapabilityEnabled` 逐字相同：这一下会改变某一行的
 * 「还差一件配置」。失败给 `undefined`——界面据此不刷新，用户看到的仍是改之前那份
 * 真实状态，而不是一份编出来的。
 */
export async function setCapabilityModel(
  bridge: HostBridge,
  pluginId: string,
  key: string,
  profileId: string | null,
): Promise<CapabilityRow[] | undefined> {
  const raw = await bridge
    .call('plugin.set-model', {
      pluginId,
      key,
      ...(profileId === null ? {} : { profileId }),
    })
    .catch(() => undefined);
  return raw === undefined ? undefined : capabilityRowsOf(raw);
}
