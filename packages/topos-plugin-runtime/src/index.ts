export {
  activatePlugin,
  PluginActivationError,
  type PluginActivation,
  type PluginActivationRequest,
  type PluginContribution,
  type PluginContributionSink,
} from './activation.js';
export {
  ScopeExpiredError,
  createScopeEpoch,
  type ScopeEpochController,
  type ScopeEpochHandle,
} from './scope.js';
export {
  createPluginDataScopeRuntime,
  type PluginDataScopeRuntime,
  type PluginOpenedDataScope,
  type PluginRunScope,
  type PluginSessionScope,
  type PluginUserScope,
  type PluginWorkspaceScope,
} from './data-scopes.js';
export {
  requiredPluginDependencyClosure,
  resolvePluginGraph,
  type PluginDependencyIssue,
  type PluginDependencyIssueCode,
  type PluginGraphResolution,
} from './dependency-graph.js';
export { satisfiesSemver } from './semver.js';
export {
  activateCandidates,
  type BundledExecutablePluginCandidate,
  type InstalledPluginCandidate,
  type PluginActivationOutcome,
  type PluginCandidate,
  type PluginCandidateSource,
  type PluginPipelineResult,
  type PluginPipelineOptions,
} from './candidate-pipeline.js';
export {
  createPluginContributionRegistry,
  type OwnedPluginContribution,
  type PluginContributionRegistry,
  type PluginGenerationActivateHandler,
  type PluginGenerationActivationRollback,
  type PluginGenerationDrainHandler,
  type PluginGenerationDrainOptions,
  type PluginGenerationDrainResult,
  type PluginGenerationState,
} from './contribution-registry.js';
export {
  createPluginInvocationLedger,
  PluginGenerationDrainingError,
  PluginInvocationError,
  type PluginInvocationErrorCode,
  type PluginInvocationLedger,
  type PluginInvocationTicket,
  pluginInvocationLedgerOf,
} from './plugin-invocation-ledger.js';
export {
  createPluginPeerAccess,
  PluginPeerCallError,
  type PluginPeerAccessOptions,
  type PluginPeerCallErrorCode,
  type PluginPeerControlInvoker,
} from './plugin-peer-access.js';
export {
  capturePluginContributionGenerationSnapshot,
  PluginContributionGenerationDriftError,
  type PluginContributionGenerationSnapshot,
} from './contribution-generation-snapshot.js';
export {
  capturePluginEventReplayEntrySnapshot,
  PluginEventReplayOwnerConflictError,
} from './event-replay-entries.js';
export {
  discoverInstalledPlugins,
  pluginPackageDigest,
  type InstalledPluginDiscovery,
  type InstalledPluginDiscoveryOptions,
  type ObservedInstalledPlugin,
  type PluginDiscoveryErrorCode,
  type RejectedPluginCandidate,
} from './installed-discovery.js';
export {
  createInstalledPluginLifecycle,
  InstalledLifecycleError,
  type InstalledLifecycleApproveRequest,
  type InstalledLifecycleOptions,
  type InstalledLifecycleObjectReference,
  type InstalledLifecyclePersistence,
  type InstalledLifecycleRequest,
  type InstalledLifecycleSnapshot,
  type InstalledLifecycleSnapshotRecord,
  type InstalledLifecycleVerdict,
  type InstalledPluginLifecycle,
} from './installed-lifecycle.js';
export {
  generateBundledPluginCatalog,
  parseBundledPluginCatalog,
  parsePluginDistributionPolicy,
  PluginCatalogError,
  type BundledPluginCatalog,
  type BundledPluginCatalogEntry,
  type BundledPluginPackage,
  type BundledRuntimeDependencies,
  type PluginDistributionPolicy,
  type PluginDistributionProfile,
  type PluginDistributionSelection,
} from './bundled-catalog.js';
export {
  loadBundledPluginCandidates,
  type BundledPluginLoadErrorCode,
  type BundledPluginLoadOptions,
  type BundledPluginLoadResult,
  type RejectedBundledPlugin,
} from './bundled-loader.js';
export {
  generateWorkspaceBundledPluginCatalog,
  stageWorkspaceBundledPluginCatalog,
} from './workspace-catalog.js';
export {
  stageRuntimeDependencies,
  type RuntimeDependencyTarget,
  type RuntimeDependencyWorkspacePackage,
  type StageRuntimeDependenciesOptions,
} from './runtime-dependencies.js';
export {
  startPluginRuntimeHost,
  type PluginRuntimeDiagnostic,
  type PluginRuntimeCatalogEntry,
  type PluginRuntimeHost,
  type PluginRuntimeHostOptions,
  type PluginRuntimeSnapshot,
  type PluginPreActivationBlock,
} from './host-runtime.js';
export {
  startFilesystemPluginRuntimeHost,
  type FilesystemPluginRuntimeHostOptions,
} from './filesystem-host.js';
export {
  signLegacyOwnershipCatalogPayload,
  verifyLegacyOwnershipProof,
  type LegacyOwnershipTrustKey,
  type VerifiedLegacyOwnershipProof,
} from './legacy-ownership-proof.js';
export {
  LegacyOwnershipConflictError,
  LegacyOwnershipRegistryCorruptError,
  createLegacyOwnershipRegistry,
  exportLegacyOwnershipProofs,
  type LegacyOwnershipProofImported,
  type LegacyOwnershipReference,
  type LegacyOwnershipRegistry,
  type LegacyOwnershipSnapshot,
} from './legacy-ownership-registry.js';
export { type PluginCompatArtifactIdentity } from './candidate-pipeline.js';
export {
  reconcileLegacyOwnershipManifest,
  type LegacyCompatReconciliation,
} from './legacy-compat-reconciliation.js';
export { importLegacyOwnershipProofsBefore } from './legacy-ownership-portable.js';
export { generateLegacyOwnershipCatalogPayload } from './legacy-ownership-catalog.js';
export {
  LegacyOwnershipTrustAssetError,
  bootstrapPlatformLegacyOwnershipAuthority,
  createPlatformLegacyOwnershipAuthority,
  type PlatformLegacyOwnershipAuthority,
} from './legacy-ownership-authority.js';
export {
  migrationBlocksOf,
  runPluginMigrations,
  type PluginMigrationCoordinatorOptions,
  type PluginMigrationReport,
  type PluginMigrationState,
} from './migration-coordinator.js';
export {
  materializeAgentContributions,
  materializeExpertPackageProjection,
  materializePluginCommandReservations,
  materializePluginProcessCommandReservations,
  materializePluginDiagnostics,
  materializePluginExternalInput,
  materializePluginPromptVars,
  materializePluginRunContributions,
  activatePluginRunContributions,
  planPluginRunPreparations,
  type ActivePluginRunContributions,
  type MaterializedAgentContributions,
  type MaterializedPluginRunContributions,
  type PlannedPluginRunPreparations,
} from './agent-contributions.js';
export {
  materializePluginModelBindingSlots,
  type MaterializedPluginModelBindingSlots,
} from './model-binding-slots.js';
export {
  assertLegacyCliCompatibilityDeclarations,
  dispatchLegacyPluginCliCompatibility,
  type LegacyCliCompatibilityDeclarationSource,
} from './legacy-cli-compatibilities.js';
export {
  materializePluginRunPlatformNeeds,
  type MaterializedPluginRunPlatformNeeds,
} from './run-platform-needs.js';
export {
  assertNoReservedPluginPromptFlags,
  materializePluginPromptGeneration,
  materializePluginPromptFlagDeclarations,
  materializePluginPromptFlags,
  PluginPromptFlagDeclarationError,
  type MaterializedPluginPromptGeneration,
  type MaterializedPluginPromptFlagDeclarations,
  type PluginPromptFlagDeclarationErrorCode,
} from './prompt-contributions.js';
export {
  createPluginExtensionSlotAccess,
  PluginSlotLeaseExpiredError,
  PluginSlotScopeError,
  materializePluginSlots,
  type MaterializedPluginSlot,
  type PluginSlotConsumer,
  type PluginSlotDescriptor,
} from './extension-slots.js';
export {
  materializePluginCommandGeneration,
  materializePluginCliCommandListings,
  materializePluginCliCommands,
  type MaterializedPluginCliCommandGeneration,
  type MaterializedPluginCommandGeneration,
} from './cli-commands.js';
export {
  materializePluginPromptCommandGeneration,
  type MaterializedPluginPromptCommandGeneration,
} from './prompt-command-generation.js';
export {
  materializePluginExpertGeneration,
  PluginExpertGenerationError,
  type MaterializedPluginExpertGeneration,
  type PluginExpertGenerationErrorCode,
} from './expert-generation.js';
export {
  materializePluginEventInterceptorGeneration,
  PluginEventInterceptorGenerationError,
  type MaterializedPluginEventContribution,
  type MaterializedPluginEventInterceptorGeneration,
  type PluginEventInterceptorGenerationErrorCode,
} from './event-interceptor-generation.js';
export {
  materializePluginExecutionGeneration,
  PluginExecutionGenerationError,
  type MaterializedPluginExecutionGeneration,
  type PluginExecutionGenerationErrorCode,
  type PluginExecutionGenerationOptions,
} from './execution-generation.js';
export { materializePluginSessionPresentation } from './session-projections.js';
export { materializePluginSessionPolicy } from './session-policies.js';
export {
  CompatProjectionError,
  loadCompatProjectionRules,
  projectCompatEvent,
  type CompatProjectionCapsule,
  type CompatProjectionEvent,
  type CompatProjectionResult,
} from './compat-projection.js';
export {
  CompatMaterializationError,
  appendCompatMaterializedEvent,
  createCompatMaterializationPlan,
  prepareCompatMaterialization,
  type CompatMaterializationErrorCode,
  type CompatMaterializationPlan,
  type CompatMaterializationTarget,
  type PrepareCompatMaterializationInput,
  type PreparedCompatMaterialization,
} from './compat-materialization.js';
export {
  materializeExpertPackageManifest,
  registerStaticExpertPackageMigrations,
  type StaticExpertPackageMigrationSource,
} from './expert-package-migrations.js';
