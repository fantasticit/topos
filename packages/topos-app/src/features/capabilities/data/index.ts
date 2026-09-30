export {
  loadCapabilities,
  setCapabilityEnabled,
  setCapabilityModel,
} from '@/features/capabilities/data/capability-commands.js';
export {
  approveKernelPlugin,
  loadKernelPlugins,
  removeKernelPlugin,
  revokeKernelPlugin,
} from '@/features/capabilities/data/kernel-plugin-commands.js';
export { PLUGIN_DEV_SKILL } from '@/features/capabilities/data/plugin-dev.js';
export { loadPluginCommands } from '@/features/capabilities/data/plugin-slash-commands.js';
export { loadPluginSurfaces } from '@/features/capabilities/data/plugin-surface.js';
export {
  activeCatalogSurfaces,
  loadPluginCatalog,
  pluginCatalogRowsOf,
  type PluginCatalogRow,
  type PluginCatalogSlot,
  type PluginCatalogSurface,
} from '@/features/capabilities/data/plugin-catalog.js';
