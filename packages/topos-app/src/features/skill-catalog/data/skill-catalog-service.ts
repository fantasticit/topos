import { listTeamOptions } from '@/features/skill-catalog/data/catalog-commands.js';
import {
  clearSummon,
  currentSummon,
  listSummonable,
  selectSummon,
} from '@/features/skill-catalog/data/summon-commands.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { CatalogService } from '../model/skill-catalog-service.js';
export function createCatalogService(bridge: HostBridge | undefined): CatalogService | undefined {
  if (bridge === undefined) {
    return undefined;
  }
  return {
    listSummonable: (scope) => listSummonable(bridge, scope),
    currentSummon: (scope) => currentSummon(bridge, scope),
    selectSummon: (input) => selectSummon(bridge, input),
    clearSummon: (scope) => clearSummon(bridge, scope),
    listTeamOptions: (scope) => listTeamOptions(bridge, scope),
  };
}
