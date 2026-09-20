import type { LiveAction } from '@/app/composition/live-state.js';
import { useAssetCatalogRefresh } from '@/features/skill-catalog/application/index.js';
import type { SkillCatalogService } from '@/features/skill-catalog/model/index.js';
import { reportTo } from '@/shared/lib/report-error.js';

/** 把用户技能目录失效通知接入应用唯一的技能快照。 */
export function useAppAssetCatalogRefresh(
  service: SkillCatalogService | undefined,
  workspaceId: string | null,
  dispatch: (action: LiveAction) => void,
): void {
  useAssetCatalogRefresh({
    service,
    workspaceId,
    onRefresh: (skills) => {
      dispatch({ type: 'hydrate', skills });
    },
    onError: reportTo(dispatch),
  });
}
