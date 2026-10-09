import { asAssets } from '@/features/launchpad/data/assets-parse.js';
import { asSummonCatalog } from '@/features/launchpad/model/summon-catalog.js';
import { type TeamOption } from '@/features/launchpad/model/catalog-types.js';
import { type ListedAsset } from '@/platform/host/contracts/asset-listings.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

/**
 * 一个工作区里仍由 App 消费的资产目录：专家。
 *
 * 拉不回来时给空表而不是让整页崩掉：老版本的 sidecar 不认这个方法，代价至多是
 * 发射台暂时没有专家条目。Workflow 的目录与控制面由插件自己拥有，App 不预取一份
 * 没有消费者的影子状态。
 */
export async function loadWorkspaceAssets(
  bridge: HostBridge,
  workspaceId: string,
): Promise<{ experts: ListedAsset[] }> {
  const experts = await bridge.call('expert.list', { workspaceId }).catch(() => []);
  return { experts: asAssets(experts) };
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
  return catalog.groups.map((team): TeamOption => {
    const description = team.displayDescription ?? team.description;
    return {
      id: team.id,
      provider: team.provider,
      builtin: team.removable !== true,
      ...(team.displayName === undefined ? {} : { displayName: team.displayName }),
      ...(description === undefined ? {} : { description }),
    };
  });
}
