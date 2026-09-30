export {
  activatePlugin,
  PluginActivationError,
  type PluginActivation,
  type PluginActivationRequest,
  type PluginContribution,
} from './activation.js';
export {
  ScopeExpiredError,
  createScopeEpoch,
  type ScopeEpochController,
  type ScopeEpochHandle,
} from './scope.js';
export {
  resolvePluginGraph,
  type PluginDependencyIssue,
  type PluginDependencyIssueCode,
  type PluginGraphResolution,
} from './dependency-graph.js';
export { satisfiesSemver } from './semver.js';
export {
  activateCandidates,
  type PluginActivationOutcome,
  type PluginCandidate,
  type PluginCandidateSource,
  type PluginPipelineResult,
} from './candidate-pipeline.js';
