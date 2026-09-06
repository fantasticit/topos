import {
  adoptAppearance,
  pullAppearance,
  pushAppearance,
} from '@/features/preferences/data/appearance-sync.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { PreferenceService } from '../model/preferences-service.js';
export function createPreferenceService(
  bridge: HostBridge | undefined,
): PreferenceService | undefined {
  if (bridge === undefined) {
    return undefined;
  }
  return {
    pullAppearance: (dispatch) => pullAppearance(bridge, dispatch),
    adoptAppearance: (dispatch) => adoptAppearance(bridge, dispatch),
    pushAppearance: (state) => pushAppearance(bridge, state),
    subscribe: (listener) => bridge.subscribe(listener),
  };
}
