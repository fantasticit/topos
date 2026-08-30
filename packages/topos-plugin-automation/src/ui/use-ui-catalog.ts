import { useEffect, useState } from 'react';
import type { UiCatalog } from '@topos/ui-extension';
import { skillsFromCatalog, summonsFromCatalog } from './catalog-records.js';

import type {
  CapabilityRow,
  ListedModel,
  ListedWorkspace,
  LaunchpadAsset,
  SummonCard,
} from './contracts.js';

interface CatalogState {
  readonly workspaces: readonly ListedWorkspace[];
  readonly models: readonly ListedModel[];
  readonly capabilities: readonly CapabilityRow[];
  readonly error: string;
}

/** 目录状态属于插件挂载实例；不会读写 App 的全局状态。 */
export function useUiCatalog(catalog: UiCatalog | undefined): CatalogState {
  const [state, setState] = useState<CatalogState>({
    workspaces: [],
    models: [],
    capabilities: [],
    error: '',
  });
  useEffect(() => {
    if (catalog === undefined) {
      return;
    }
    let active = true;
    void Promise.all([catalog.workspaces(), catalog.models(), catalog.capabilities()]).then(
      ([workspaces, models, capabilities]) => {
        if (active) {
          setState({ workspaces, models, capabilities, error: '' });
        }
      },
      (error: unknown) => {
        if (active) {
          setState((before) => ({ ...before, error: messageOf(error) }));
        }
      },
    );
    return () => {
      active = false;
    };
  }, [catalog]);
  return state;
}

interface AssetState {
  readonly skills: readonly LaunchpadAsset[];
  readonly summons: readonly SummonCard[];
  readonly error: string;
}

export function useUiAssets(catalog: UiCatalog | undefined, workspaceId: string): AssetState {
  const [state, setState] = useState<AssetState>({ skills: [], summons: [], error: '' });
  useEffect(() => {
    if (catalog === undefined) {
      return;
    }
    let active = true;
    void Promise.all([
      catalog.query('skills', { workspaceId }),
      catalog.query('summons', { workspaceId }),
    ]).then(
      ([skills, summons]) => {
        if (active) {
          setState({
            skills: skillsFromCatalog(skills, workspaceId),
            summons: summonsFromCatalog(summons),
            error: '',
          });
        }
      },
      (error: unknown) => {
        if (active) {
          setState((before) => ({ ...before, error: messageOf(error) }));
        }
      },
    );
    return () => {
      active = false;
    };
  }, [catalog, workspaceId]);
  return state;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
