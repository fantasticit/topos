import type { PluginCandidate } from './candidate-pipeline.js';
import type { PluginRuntimeDiagnostic } from './host-runtime-contract.js';

export interface PluginCandidateSelection {
  readonly candidates: readonly PluginCandidate[];
  readonly diagnostics: readonly PluginRuntimeDiagnostic[];
}

export function selectPluginCandidates(
  bundled: readonly PluginCandidate[],
  installed: readonly PluginCandidate[],
  allowInstalledOverride: boolean,
): PluginCandidateSelection {
  const selected = new Map(bundled.map((candidate) => [candidate.manifest.id, candidate]));
  const diagnostics: PluginRuntimeDiagnostic[] = [];
  for (const candidate of installed) {
    const existing = selected.get(candidate.manifest.id);
    if (existing !== undefined && !allowInstalledOverride) {
      diagnostics.push(
        Object.freeze({
          source: 'installed' as const,
          code: 'PLUGIN_INSTALLED_OVERRIDE_REJECTED',
          reason: '用户安装插件不得覆盖随发行物提供的同名插件。',
          pluginId: candidate.manifest.id,
          packageRoot: candidate.packageRoot,
        }),
      );
      continue;
    }
    selected.set(candidate.manifest.id, candidate);
  }
  return Object.freeze({
    candidates: Object.freeze([...selected.values()]),
    diagnostics: Object.freeze(diagnostics),
  });
}
