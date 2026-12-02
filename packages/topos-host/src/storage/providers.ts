import {
  STORAGE_MAINTENANCE_KIND,
  type StorageMaintenanceContribution,
} from '@topos/plugin-node-api';
import type { ToposHost } from '../host.js';

export function maintenanceProviders(host: ToposHost) {
  return (host.pluginContributions?.list(STORAGE_MAINTENANCE_KIND) ?? [])
    .filter((entry) => host.pluginContributions?.generationState(entry.plugin) === 'active')
    .map((entry) => ({ ...entry, contribution: entry.value as StorageMaintenanceContribution }))
    .filter((entry) => entry.contribution?.protocolVersion === 1);
}

export async function retainedByProvider(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
): Promise<boolean> {
  for (const provider of maintenanceProviders(host)) {
    if (!provider.contribution.retention) {
      return true;
    }
    const reasons = await provider.contribution.retention(
      { process: host.process, userId: host.userId },
      { workspaceId, sessionId },
    );
    if (!Array.isArray(reasons) || reasons.length > 0) {
      return true;
    }
  }
  return false;
}
