export {
  capabilityRowsOf,
  loadCapabilities,
  setCapabilityEnabled,
  setCapabilityModel,
} from '@/features/capabilities/data/capability-commands.js';
export { loadPluginCommands } from '@/features/capabilities/data/plugin-slash-commands.js';
export {
  PLUGIN_CATALOG_SETTINGS_GROUPS,
  activeCatalogSurfaces,
  catalogInspectorSurfaces,
  catalogTranscriptCardSurfaces,
  pluginCatalogRowsOf,
  pluginSettingsPanesOf,
  type PluginCatalogRow,
  type PluginCatalogSettingsGroup,
  type PluginCatalogSlot,
  type PluginCatalogSurface,
  type PluginSettingsPaneEntry,
  type PluginSettingsPaneKey,
  type PluginInspectorSurface,
} from '@/features/capabilities/data/plugin-catalog.js';
export { type PluginCatalogFileSource } from '@/features/capabilities/data/plugin-catalog-file-sources.js';
export {
  PLUGIN_CONFIG_HANDLE_PREFIX,
  pluginConfigEntries,
  pluginConfigHandle,
  pluginConfigIdOf,
  pluginConfigPaneOf,
  pluginConfigTargets,
  pluginSettingsSurfaceOf,
  type PluginConfigEntry,
} from '@/features/capabilities/data/plugin-config.js';
export {
  brandIconMapOf,
  type PluginCatalogBrandIcon,
} from '@/features/capabilities/data/plugin-catalog-brand-icons.js';
