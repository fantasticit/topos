import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { SkillAvatarSource } from '../model/skill-avatar.js';

export function createSkillAvatarSource(
  bridge: HostBridge | undefined,
): SkillAvatarSource | undefined {
  return bridge === undefined
    ? undefined
    : {
        read: (ref) =>
          bridge.call('skill.avatar', {
            workspaceId: ref.workspaceId,
            name: ref.name,
            path: ref.path,
          }),
      };
}
