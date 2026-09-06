import type { AvatarSource } from '@/shared/lib/avatar-source.js';
import type { HostBridge } from './host-bridge.js';
export function createAvatarSource(bridge: HostBridge | undefined): AvatarSource | undefined {
  return bridge === undefined
    ? undefined
    : { read: (ref) => bridge.call('summon.avatar', { id: ref.id, path: ref.path }) };
}
