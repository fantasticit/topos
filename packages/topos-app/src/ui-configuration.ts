import type { UiConfiguration } from '@topos/ui-extension';
import type { HostBridge } from './host-bridge.js';

export function createUiConfiguration(
  bridge: HostBridge | undefined,
  allowed: readonly string[],
): UiConfiguration {
  return {
    subscribe(namespace, listener) {
      if (!allowed.includes(namespace)) {
        throw new Error('插件未声明该配置通知命名空间。');
      }
      if (bridge === undefined) {
        return () => undefined;
      }
      return bridge.subscribe((event) => {
        if (event.type === 'configuration' && event.namespace === namespace) {
          listener();
        }
      });
    },
  };
}
