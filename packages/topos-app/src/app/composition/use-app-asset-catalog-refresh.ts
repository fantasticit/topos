import type { LiveAction } from '@/app/composition/live-state.js';
import { useAssetCatalogRefresh } from '@/features/skill-catalog/application/index.js';
import type { SkillCatalogService } from '@/features/skill-catalog/model/index.js';
import type { ListedAsset } from '@/platform/host/contracts/asset-listings.js';
import { reportTo } from '@/shared/lib/report-error.js';

/** 把用户技能目录失效通知接入应用唯一的技能快照。 */
export function useAppAssetCatalogRefresh(
  service: SkillCatalogService | undefined,
  workspaceId: string | null,
  skills: readonly ListedAsset[],
  dispatch: (action: LiveAction) => void,
): void {
  useAssetCatalogRefresh({
    service,
    workspaceId,
    skills,
    onRefresh: (skills) => {
      dispatch({ type: 'hydrate', skills });
    },
    onError: reportTo(dispatch),
  });
}
