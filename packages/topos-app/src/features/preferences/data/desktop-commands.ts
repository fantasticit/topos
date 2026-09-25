import type { HostBridge } from '@/platform/host/host-bridge.js';

export async function rememberDesktopPreference(
  bridge: HostBridge,
  kind: 'background' | 'client-notifications' | 'pet-independent',
  enabled: boolean,
): Promise<void> {
  await bridge.call(`desktop.remember-${kind}`, { enabled });
}
