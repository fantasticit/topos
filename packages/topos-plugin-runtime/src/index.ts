export {
  collectSafeDiagnostics,
  collectComponentVersions,
  collectLicenseEntries,
} from './safe-diagnostics.js';
export {
  activatePlugin,
  PluginActivationError,
  type PluginActivation,
  type PluginActivationRequest,
  type PluginContribution,
  type PluginContributionSink,
} from './activation.js';
export { localPluginCleanupIds } from './activation-failure.js';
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
  PluginPresentationUnavailableError,
  PluginSessionControlUnavailableError,
  type PluginDataScopeRuntimeOptions,
} from './data-scope-peers.js';
export {
  actOnPluginSessionQueue,
  claimPluginSessionInput,
  DuplicateSessionInputClaimError,
  InvalidSessionInputClaimError,
  pluginSessionQueueDeclared,
  releasePluginSessionInput,
  type PluginSessionInputClaimResult,
  type SessionInputClaimRequest,
} from './session-inputs.js';
export {
  collectPluginSessionContext,
  sessionContextDroppedLogLine,
  type PluginSessionContextDropReason,
  type PluginSessionContextDroppedNotice,
  type SessionContextCollectOptions,
  type SessionContextCollectRequest,
} from './session-contexts.js';
export {
  InvalidSummonListingError,
  listPluginSummonables,
  pluginPackageGroupsAvailable,
  pluginSummonProviderRunning,
  removePluginSummonable,
  resolvePluginSummon,
  SummonTransitionCommitError,
  transitionPluginSummon,
  type PluginSummonable,
  type PluginSummonChange,
  type PluginSummonCommitOutcome,
  type PluginSummonLookup,
} from './summon-providers.js';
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
  type PluginContributionRegistryOptions,
} from './contribution-registry.js';
export {
  projectionDroppedLogLine,
  type PluginProjectionDroppedListener,
  type PluginProjectionDroppedNotice,
} from './projection-diagnostics.js';
export {
  createPluginInvocationLedger,
  PluginGenerationDrainingError,
  PluginInvocationError,
  type PluginInvocationErrorCode,
  type PluginInvocationLedger,
  type PluginInvocationTicket,
  pluginInvocationLedgerOf,
} from './plugin-invocation-ledger.js';
export { isPlatformControlContribution, platformControlViolationOf } from './control-contract.js';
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
export { pluginPackageDigest } from './package-digest.js';
export { inspectLocalPlugin, type LocalPluginInspection } from './local-plugin-inspection.js';
export {
  createPluginInstallationService,
  type PluginInstallationOptions,
  type PluginInstallationPreview,
  type PluginInstallationReceipt,
} from './plugin-installation.js';
export { recoverPluginInstallations } from './plugin-install-recovery.js';
export { PluginInstallationError, withPluginInstallationLock } from './plugin-install-store.js';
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
export type { BundledContentVerification } from './bundled-structure.js';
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
  type StageWorkspaceBundledPluginCatalogOptions,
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
  type PluginStartupTraceListener,
  type PluginRuntimeSnapshot,
  type PluginPreActivationBlock,
} from './host-runtime.js';
export {
  startFilesystemPluginRuntimeHost,
  type FilesystemPluginRuntimeHostOptions,
} from './filesystem-host.js';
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
  type PluginRunPeersFor,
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
  materializeExpertPackageManifest,
  registerStaticExpertPackageMigrations,
  type StaticExpertPackageMigrationSource,
} from './expert-package-migrations.js';
export {
  environmentSwitchOf,
  resolvePluginEnablement,
  type PluginEnablement,
  type PluginEnablementInput,
  type PluginEnablementState,
} from './plugin-enablement.js';
export {
  aggregateDeclaredInternals,
  declaredInternalsOfSnapshot,
  type DeclaredInternals,
  type DeclaredInternalsSource,
} from './declared-internals.js';
export {
  resolveDeferredToolGroups,
  type ResolvedDeferredToolGroups,
} from './deferred-tool-groups.js';

export { assertOwnerBoundModelSlot } from './model-binding-slots.js';
export type { PluginInstallationMaintenance } from './plugin-mutation-recovery.js';
