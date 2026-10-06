import type { HostBridge } from '@/platform/host/host-bridge.js';
import { callPluginControl } from '@/platform/host/plugin-control.js';
import { RpcError } from '@/platform/host/rpc-client.js';
import { DESKTOP_PET_LIST_CONTROL_METHOD } from '@topos/plugin-desktop-pet/browser';

function isDisabled(error: unknown): boolean {
  if (!(error instanceof RpcError) || typeof error.data !== 'object' || error.data === null) {
    return false;
  }
  return (error.data as Readonly<Record<string, unknown>>).code === 'PLUGIN_DISABLED';
}

/** 停用插件等同没有可选宠物；其余控制面与传输失败必须交给现有错误出口。 */
export async function listDesktopPets(bridge: HostBridge): Promise<unknown> {
  try {
    return await callPluginControl(bridge, DESKTOP_PET_LIST_CONTROL_METHOD);
  } catch (error) {
    if (isDisabled(error)) {
      return [];
    }
    throw error;
  }
}
