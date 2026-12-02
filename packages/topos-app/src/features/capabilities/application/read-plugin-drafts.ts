import {
  pluginRecord,
  type PluginManagementBridge,
  type PluginDraftDocument,
} from '../model/plugin-management.js';
export async function readPluginDrafts<T>(
  bridge: PluginManagementBridge,
  kind: 'sources' | 'publish-drafts',
): Promise<PluginDraftDocument<T>> {
  const row = pluginRecord(await bridge.call(`plugin.${kind}.list`));
  if (row.schemaVersion !== 1 || !Number.isSafeInteger(row.revision) || !Array.isArray(row.items)) {
    throw new Error('INVALID_PLUGIN_DRAFTS');
  }
  return row as unknown as PluginDraftDocument<T>;
}
