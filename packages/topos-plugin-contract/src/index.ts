export { pluginIdOf, pluginKeyOf } from './identity.js';
export {
  PLUGIN_EVENT_TYPE_PREFIX,
  parsePluginEventType,
  pluginEventType,
  type ParsedPluginEventType,
  type PluginEventType,
} from './event-type.js';
export { DECLARATION_KEYS } from './manifest-fields.js';
export { parseToposPluginManifest } from './manifest.js';
export { RESERVED_TOOL_NAMES, TOOL_SUBJECT_MAX_FIELDS } from './tool-declaration.js';
export { DERIVED_SESSION_MARK_GRAMMAR } from './derived-session-declaration.js';
export { METRIC_KEY_GRAMMAR, METRIC_TITLE_LIMIT } from './metric-declaration.js';
export {
  STORAGE_DATA_DIR_GRAMMAR,
  STORAGE_DECLARATION_LIMIT,
  STORAGE_PURPOSE_LIMIT,
} from './storage-declaration.js';
export { INTERNAL_TERMS_LIMIT, INTERNAL_TERM_LENGTH_LIMIT } from './internal-terms-declaration.js';
export {
  BRAND_ICONS_MIN_PROTOCOL,
  DECLARED_INTERNALS_MIN_PROTOCOL,
  DEFERRED_MIN_PROTOCOL,
} from './manifest.js';
export { DEFERRED_GROUP_ID_GRAMMAR } from './deferred-declaration.js';
export { BRAND_ICON_BYTES_LIMIT } from './brand-icon-declaration.js';
export { FILE_SOURCE_TITLE_LIMIT } from './file-source-declaration.js';
export {
  MENTION_SOURCE_HINT_LIMIT,
  MENTION_SOURCE_TITLE_LIMIT,
} from './mention-source-declaration.js';
export {
  PLUGIN_READINESS_TEXT_LIMIT,
  pluginReadinessOf,
  type PluginReadiness,
  type PluginReadinessDeclaration,
} from './readiness-declaration.js';
export {
  parseProcessPermissionsV1,
  PROCESS_ENTRY_BINDING_MIN_PROTOCOL,
} from './process-capability.js';
export { parsePluginMigrationDeclaration } from './migration-declaration.js';
export {
  parseSurfacePlatformRequest,
  SURFACE_PLATFORM_CAPABILITIES,
  SURFACE_REPORT_LABEL_MAX_LENGTH,
  SURFACE_REPORT_MAX_HEIGHT,
  SURFACE_SUBSCRIPTION_ID_MAX_LENGTH,
  type SurfacePlatformCapability,
  type SurfaceReport,
  type SurfaceInstancesPush,
  type SurfaceTopicPush,
  type SurfaceInputRequestAction,
  type SurfacePlatformRequest,
} from './surface-bridge.js';
export { SURFACE_PROPERTIES } from './surface-appearance.js';
export type {
  SurfaceAppearancePush,
  SurfaceAppearanceReady,
  SurfaceColors,
} from './surface-appearance.js';
export {
  PLUGIN_SETTINGS_GROUPS,
  PLUGIN_STATES,
  PluginManifestError,
  negotiatePluginProtocol,
  type PluginCapabilityDeclaration,
  type PluginCliCommandDeclaration,
  type PluginContributionDeclarations,
  type PluginDerivedSessionDeclaration,
  type PluginDependencyDeclaration,
  type PluginExpertDeclaration,
  type PluginLegacySourceDeclaration,
  type PluginMetricDeclaration,
  type PluginStorageDeclaration,
  type PluginFileSourceDeclaration,
  type PluginBrandIconDeclaration,
  type PluginDeferredDeclaration,
  type PluginMentionSourceDeclaration,
  type PluginMigrationDeclaration,
  type PluginMigrationTargetDeclaration,
  type PluginProtocolNegotiation,
  type PluginProtocolVersion,
  type PluginRuntimeDeclaration,
  type ProcessCapabilityRequestV1,
  type ProcessCwdKindV1,
  type ProcessExecutableBindingV1,
  type ProcessExecutableRequestV1,
  type ProcessHealthV1,
  type ProcessPermissionsV1,
  type ProcessSha256Digest,
  type ProcessSignalV1,
  type PluginSessionPresentation,
  type PluginSessionIdentity,
  type PluginSessionExecutor,
  type PluginSessionEngineBinding,
  type PluginSessionEngineDeclaration,
  type PluginSessionEngineSelection,
  type SessionEnginePermission,
  type PluginSurfaceDeclaration,
  type PluginSettingsGroup,
  type PluginSettingsPlacement,
  type PluginSurfaceLayout,
  type PluginSurfaceLifecycle,
  type PluginSurfaceExecution,
  type PluginSurfaceSlot,
  type PluginSurfaceVisibility,
  type PluginComposerPlacement,
  type PluginComposerVisibility,
  type PluginToolDeclaration,
  type PluginState,
  type ToposPluginManifest,
} from './types.js';
export { PLATFORM_CATALOG_NAV_ORDER, RESERVED_PRIMARY_NAV_ORDERS } from './types.js';
export {
  parseComposerInputTicket,
  type ComposerInputSubmission,
  type ComposerInputTicket,
} from './composer-input.js';

export {
  sidebarDeclarationOf,
  parseSidebarSection,
  type PluginSidebarSectionDeclaration,
  type PluginSidebarSectionData,
  type PluginSidebarItem,
} from './sidebar-section.js';
export type { DockIconState } from './surface-desktop-appearance.js';

export { sessionExecutorOf, sessionIdentityOf } from './session-presentation-parser.js';
export {
  SESSION_ENGINES_MIN_PROTOCOL,
  SESSION_ENGINE_NEEDS_NEW_SESSION_CODE,
  SESSION_ENGINE_PERMISSION_UNAVAILABLE_CODE,
  SESSION_ENGINE_PERMISSIONS,
  SESSION_ENGINE_THINKING_LIMIT,
  SESSION_ENGINE_UNCLAIMED_CODE,
  sessionEngineBindingOf,
  sessionEngineSelectionOf,
} from './session-engine-declaration.js';
export {
  SOURCE_QUOTA_MIN_PROTOCOL,
  SOURCE_QUOTA_STATES,
  sourceQuotaSnapshotOf,
  type PluginSourceQuotaSnapshot,
  type SourceQuotaState,
  type SourceQuotaWindow,
} from './source-quota.js';

export {
  parseModelProviders,
  type ModelProviderDeclaration,
} from './model-provider-declaration.js';
export * from './connection-declaration.js';

export * from './connection-implementation.js';
