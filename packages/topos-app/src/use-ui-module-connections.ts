import { useEffect } from 'react';
import type { UiServicesFactory } from '@topos/ui-extension';
import { appUiModuleHost } from './ui-extensions.js';
import type { CapabilityRow } from './live-state.js';
import {
  subscribeUiActivationFailures,
  subscribeUiActivationWarnings,
} from './ui-activation-failures.js';

export function useUiModuleConnections(
  services: UiServicesFactory,
  capabilities: readonly CapabilityRow[],
): void {
  useEffect(() => {
    const off = subscribeUiActivationFailures((owner, message) => {
      services(owner).feedback?.error(
        `插件界面加载失败：${message}。请重新启用插件；如仍失败，请查看诊断。`,
      );
    });
    const offWarnings = subscribeUiActivationWarnings((owner, message) => {
      services(owner).feedback?.warning?.(message);
    });
    appUiModuleHost.setServices(services);
    return () => {
      appUiModuleHost.setServices(undefined);
      off();
      offWarnings();
    };
  }, [services]);
  useEffect(() => {
    const enabledByOwner = new Map<string, boolean>();
    for (const capability of capabilities) {
      enabledByOwner.set(
        capability.packageName,
        (enabledByOwner.get(capability.packageName) ?? true) && capability.enabled,
      );
    }
    for (const [owner, enabled] of enabledByOwner) {
      void appUiModuleHost.setEnabled(owner, enabled).catch(() => undefined);
    }
  }, [capabilities]);
}
