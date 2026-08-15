import type { DocStore } from '@topos/core';
import { auditPluginManifest, type PluginAudit } from '@topos/core';

import { HostError } from './errors.js';

const ENABLED_KEY = 'plugins/enabled.json';

export interface PluginListItem {
  readonly id: string;
  readonly enabled: boolean;
  readonly audit?: PluginAudit | undefined;
  readonly error?: string | undefined;
}

export async function readEnabledSet(docs: DocStore): Promise<ReadonlySet<string>> {
  const raw = await docs.read(ENABLED_KEY);
  if (raw === null) {
    return new Set();
  }
  const parsed = JSON.parse(raw) as { ids?: unknown };
  const ids = Array.isArray(parsed.ids)
    ? parsed.ids.filter((id): id is string => typeof id === 'string')
    : [];
  return new Set(ids);
}

export async function writeEnabledSet(docs: DocStore, ids: ReadonlySet<string>): Promise<void> {
  await docs.write(ENABLED_KEY, JSON.stringify({ ids: [...ids].sort() }));
}

export async function auditPluginText(packageText: string): Promise<PluginAudit> {
  try {
    return auditPluginManifest(packageText);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new HostError('PLUGIN_MANIFEST_INVALID', message, { rpcCode: -32006 });
  }
}

export function shouldLaunch(enabled: ReadonlySet<string>, pluginId: string): boolean {
  return enabled.has(pluginId);
}
