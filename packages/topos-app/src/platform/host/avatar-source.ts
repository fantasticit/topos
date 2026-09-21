import { avatarWorkspaceOf } from '@topos/ui/features/skill-catalog/model/summon-catalog.js';

import type { AvatarSource } from '@/shared/lib/avatar-source.js';
import type { HostBridge } from './host-bridge.js';

/**
 * 取一张头像的字节。**两种来源走同一条方法**（`topos-agent-identity` D3）。
 *
 * `summon.avatar` 的分叉判据是**给没给 `id`**：给了即"包里那一位"，没给而给了
 * `workspaceId` 即工作区里自建的那一位。判据写在宿主那一侧（`summon-rpc.ts`），
 * 这里只负责按引用挑参数——**挑法只有这一处**，因为 `avatarWorkspaceOf` 是
 * 合成那一侧（`summon-catalog.ts` 的 `cardAvatarOf`）的同一份实现的反面。
 *
 * **工作区那一路必须真的不带 `id`**，而不是带一个空的：宿主那边
 * `optionalString(params, 'id')` 收得到空串，于是它会去找一个叫空串的包，
 * 当场 `SUMMON_NOT_FOUND`——而界面收到失败只会退回兜底图标，一个字都不报。
 */
export function createAvatarSource(bridge: HostBridge | undefined): AvatarSource | undefined {
  if (bridge === undefined) {
    return undefined;
  }
  return {
    read: (ref) => {
      const workspaceId = avatarWorkspaceOf(ref);
      return workspaceId === undefined
        ? bridge.call('summon.avatar', { id: ref.id, path: ref.path })
        : bridge.call('summon.avatar', { workspaceId, path: ref.path });
    },
  };
}
