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
  let tail = Promise.resolve();
  return {
    pullAppearance: (dispatch) => pullAppearance(bridge, dispatch),
    adoptAppearance: (dispatch) => adoptAppearance(bridge, dispatch),
    pushAppearance: (state) => {
      // 自动同步与设置页同走此队列；旧请求即使较晚完成，也不能盖住后提交的选择。
      const current = tail.then(() => pushAppearance(bridge, state));
      tail = current.catch(() => undefined);
      return current;
    },
    subscribe: (listener) => bridge.subscribe(listener),
  };
}
