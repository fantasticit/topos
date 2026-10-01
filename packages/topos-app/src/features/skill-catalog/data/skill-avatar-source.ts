import type { HostBridge } from '@/platform/host/host-bridge.js';
import { callPluginControl } from '@/platform/host/plugin-control.js';
import type { SkillAvatarSource } from '../model/skill-avatar.js';

export function createSkillAvatarSource(
  bridge: HostBridge | undefined,
): SkillAvatarSource | undefined {
  return bridge === undefined
    ? undefined
    : {
        read: (ref) =>
          callPluginControl(bridge, 'skill.avatar', {
            workspaceId: ref.workspaceId,
            name: ref.name,
            path: ref.path,
          }),
      };
}
