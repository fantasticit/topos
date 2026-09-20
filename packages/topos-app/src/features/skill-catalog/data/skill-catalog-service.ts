import { listTeamOptions } from '@/features/skill-catalog/data/catalog-commands.js';
import { readDormantSkills } from '@/features/skill-catalog/data/dormant-skills.js';
import { refreshWorkspaceAssets } from '@/features/skill-catalog/data/catalog-refresh.js';
import {
  clearSummon,
  currentSummon,
  listSummonable,
  selectSummon,
} from '@/features/skill-catalog/data/summon-commands.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { SkillCatalogService } from '../model/skill-catalog-service.js';
export function createSkillCatalogService(
  bridge: HostBridge | undefined,
): SkillCatalogService | undefined {
  if (bridge === undefined) {
    return undefined;
  }
  return {
    listSummonable: (scope) => listSummonable(bridge, scope),
    currentSummon: (scope) => currentSummon(bridge, scope),
    selectSummon: (input) => selectSummon(bridge, input),
    clearSummon: (scope) => clearSummon(bridge, scope),
    listTeamOptions: (scope) => listTeamOptions(bridge, scope),
    readDormantSkills: () => readDormantSkills(bridge),
    refreshAssets: (workspaceId) => refreshWorkspaceAssets(bridge, workspaceId),
    subscribe: (listener) => bridge.subscribe(listener),
  };
}
