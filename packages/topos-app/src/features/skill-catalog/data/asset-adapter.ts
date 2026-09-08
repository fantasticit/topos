import { type LaunchpadAsset } from '@/features/skill-catalog/model/launchpad-asset.js';
import { type ListedAsset } from '@/platform/host/contracts/asset-listings.js';

export function assetsOf(
  skills: readonly ListedAsset[],
  experts: readonly ListedAsset[],
  workspaceId: string,
): LaunchpadAsset[] {
  return [
    ...skills.map((item) => launchpadAssetOf('skill', item, workspaceId)),
    ...experts.map((item) => launchpadAssetOf('expert', item, workspaceId)),
  ];
}

/**
 * 描述接成 `summary`：技能菜单据此**搜得到、也看得见**，而不是一排光秃秃的名字。
 *
 * **展示面那两栏原样带过来**：清单上写的是「人名 · 职业」（`personLabelOf`），
 * 而这一层是它们唯一的来路。丢在这里的话，下游只剩 `id` 可写，屏幕上就退回一排
 * 文件名——那正是这一改要治的毛病，且丢了不会有任何一处报错。
 */
function launchpadAssetOf(
  kind: LaunchpadAsset['kind'],
  item: ListedAsset,
  workspaceId: string,
): LaunchpadAsset {
  return {
    kind,
    id: item.name,
    workspaceId,
    ...(kind !== 'skill' || item.avatar === undefined ? {} : { skillAvatar: item.avatar }),
    ...(item.description === undefined ? {} : { summary: item.description }),
    ...(item.displayName === undefined ? {} : { displayName: item.displayName }),
    ...(item.profession === undefined ? {} : { profession: item.profession }),
  };
}
