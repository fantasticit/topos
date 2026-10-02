import { asAssets } from '@/features/skill-catalog/data/assets-parse.js';
import { asSummonCatalog } from '@/features/skill-catalog/model/summon-catalog.js';
import { type TeamOption } from '@/features/skill-catalog/model/catalog-types.js';
import { type ListedAsset } from '@/platform/host/contracts/asset-listings.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { asStrings } from '@/shared/lib/parse-rows.js';

/**
 * 一个工作区里仍由平台拥有的两类资产：专家、流程。
 *
 * **流程此前一次都没拉过**——宿主一直有 `workflow.list`，而界面从没调它：用户在
 * 工作区里放了流程模板，在 app 里遍寻不着，只能去命令行或文件管理器确认它还在。
 *
 * 某一类拉不回来时给空表而不是让整页崩掉：老版本的 sidecar 不认某个方法，
 * 代价至多是那一栏为空。
 *
 * 专家带描述，工作流只有名字——**这不是遗漏**：工作流那一路走的是扫目录，
 * 为的是让解析不了的坏模板也露面（用户得看得见才改得动）。
 */
export async function loadWorkspaceAssets(
  bridge: HostBridge,
  workspaceId: string,
): Promise<{ experts: ListedAsset[]; workflows: string[] }> {
  const scope = { workspaceId };
  const [experts, workflows] = await Promise.all([
    bridge.call('expert.list', scope).catch(() => []),
    bridge.call('workflow.list', scope).catch(() => []),
  ]);
  return {
    experts: asAssets(experts),
    workflows: asStrings(workflows),
  };
}

/**
 * **选得动的团队，每次打开都重新取。**
 *
 * 不复用工作区打开时灌进来的那份：模型可以在会话中途 `team_create` 出一个新团队，
 * 而一份开场缓存里没有它——用户刚让它建完，选择器里却找不到。
 */
export async function listTeamOptions(
  bridge: HostBridge,
  scope: { workspaceId: string },
): Promise<readonly TeamOption[]> {
  /*
   * **不吞错误。**
   *
   * 这里曾经 `catch { return [] }`。一次失败因此与"这个工作区里没有团队"在屏幕上
   * 完全同形——用户连着三次报「还是选不到团队」，而每一次真正的原因都在别处，
   * 恰恰是这个 `catch` 让它们全都看不见。调用方（`use-team-picker.ts`）接了
   * `onError`，让它说出去。
   */
  const catalog = asSummonCatalog(await bridge.call('summon.list', scope));
  return catalog.teams.map((team): TeamOption => {
    const description = team.displayDescription ?? team.description;
    return {
      id: team.id,
      builtin: team.removable !== true,
      ...(team.displayName === undefined ? {} : { displayName: team.displayName }),
      ...(description === undefined ? {} : { description }),
    };
  });
}
