import type { SkillCatalogService } from '@/features/skill-catalog/model/skill-catalog-service.js';
import type { ListedAsset } from '@/platform/host/contracts/asset-listings.js';
import { useEffect, useRef, useState } from 'react';

interface AssetCatalogRefreshInput {
  readonly service: SkillCatalogService | undefined;
  readonly workspaceId: string | null;
  readonly skills: readonly ListedAsset[];
  readonly onRefresh: (skills: readonly ListedAsset[]) => void;
  readonly onError: (error: unknown) => void;
}

interface AppliedRevision {
  readonly revision: number;
  readonly signature: string;
}

function signatureOf(skills: readonly ListedAsset[]): string {
  return JSON.stringify(skills);
}

/** 用户技能改变后，让每个窗口重读自己当前工作区的合并技能清单。 */
export function useAssetCatalogRefresh(input: AssetCatalogRefreshInput): void {
  const { service, workspaceId } = input;
  const [revision, setRevision] = useState(0);
  const appliedByWorkspace = useRef(new Map<string, AppliedRevision>());
  const refreshSink = useRef(input.onRefresh);
  const errorSink = useRef(input.onError);
  refreshSink.current = input.onRefresh;
  errorSink.current = input.onError;

  useEffect(() => {
    if (service === undefined) {
      return undefined;
    }
    const unsubscribe = service.subscribe((envelope) => {
      if (envelope.type === 'catalog' && envelope.change === 'user-skills') {
        setRevision((current) => current + 1);
      }
    });
    return unsubscribe;
  }, [service]);

  useEffect(() => {
    const applied = workspaceId === null ? undefined : appliedByWorkspace.current.get(workspaceId);
    if (
      service === undefined ||
      workspaceId === null ||
      revision === 0 ||
      (applied !== undefined &&
        applied.revision >= revision &&
        applied.signature === signatureOf(input.skills))
    ) {
      return undefined;
    }
    let active = true;
    void service
      .refreshSkills(workspaceId)
      .then((skills) => {
        if (active) {
          appliedByWorkspace.current.set(workspaceId, {
            revision,
            signature: signatureOf(skills),
          });
          refreshSink.current(skills);
        }
      })
      .catch((error: unknown) => {
        if (active) {
          errorSink.current(error);
        }
      });
    return () => {
      active = false;
    };
  }, [input.skills, revision, service, workspaceId]);
}
