import type {
  SkillCatalogService,
  WorkspaceAssets,
} from '@/features/skill-catalog/model/skill-catalog-service.js';
import { useEffect, useRef } from 'react';

interface AssetCatalogRefreshInput {
  readonly service: SkillCatalogService | undefined;
  readonly workspaceId: string | null;
  readonly onRefresh: (assets: WorkspaceAssets) => void;
  readonly onError: (error: unknown) => void;
}

/** 模型改动工作区资产后，重读当前工作区共用的目录快照。 */
export function useAssetCatalogRefresh(input: AssetCatalogRefreshInput): void {
  const { service, workspaceId } = input;
  const refreshSink = useRef(input.onRefresh);
  const errorSink = useRef(input.onError);
  refreshSink.current = input.onRefresh;
  errorSink.current = input.onError;

  useEffect(() => {
    if (service === undefined || workspaceId === null) {
      return undefined;
    }
    let active = true;
    let generation = 0;
    const unsubscribe = service.subscribe((envelope) => {
      if (envelope.type !== 'catalog' || envelope.workspaceId !== workspaceId) {
        return;
      }
      const requested = ++generation;
      void service
        .refreshAssets(workspaceId)
        .then((assets) => {
          if (active && requested === generation) {
            refreshSink.current(assets);
          }
        })
        .catch((error: unknown) => {
          if (active && requested === generation) {
            errorSink.current(error);
          }
        });
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [service, workspaceId]);
}
