import { asAssets } from '@/features/launchpad/data/assets-parse.js';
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
