import { listTeamOptions } from '@/features/launchpad/data/catalog-commands.js';
import {
  clearSummon,
  currentSummon,
  listSummonable,
  selectSummon,
} from '@/features/launchpad/data/summon-commands.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { LaunchpadService } from '../model/launchpad-service.js';
export function createLaunchpadService(
  bridge: HostBridge | undefined,
): LaunchpadService | undefined {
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
