/** 内置诊断贡献的组合根登记。 */
export { bundleOf as collectBundle } from '@topos/plugin-automation/node/diagnostics/bundle';
export type {
  DiagnosticsSelection,
  DiagnosticsBundle,
  ExportedSelection,
  ExportedRuns,
  ExportedTask,
  BundleTally,
} from '@topos/plugin-automation/node/diagnostics/bundle';
export { collectDiagnosticsTargets as collectTargets } from '@topos/plugin-automation/node/diagnostics/targets';
export type {
  DiagnosticsTargets,
  DiagnosticsTaskTarget,
  DiagnosticsSessionTarget,
} from '@topos/plugin-automation/node/diagnostics/targets';
export { toolFailuresOf } from '@topos/plugin-automation/node/diagnostics/tool-failures';
export type { ExportedToolFailure } from '@topos/plugin-automation/node/diagnostics/tool-failures';
export {
  DIAGNOSTICS_BUNDLE_VERSION,
  DIAGNOSTICS_BUNDLE_KIND,
} from '@topos/plugin-automation/node/diagnostics/bundle';
export { selectionOf } from '@topos/plugin-automation/node/diagnostics/selection';
