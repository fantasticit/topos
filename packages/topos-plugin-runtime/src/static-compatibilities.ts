import type { BundledExecutablePluginCandidate } from './candidate-pipeline.js';
import type { PluginContributionRegistry } from './contribution-registry.js';
import { registerStaticExpertPackageMigrations } from './expert-package-migrations.js';
import { assertLegacyCliCompatibilityDeclarations } from './legacy-cli-compatibilities.js';

export function registerStaticCompatibilities(
  registry: PluginContributionRegistry,
  candidates: readonly BundledExecutablePluginCandidate[],
): () => void {
  assertLegacyCliCompatibilityDeclarations(candidates);
  return registerStaticExpertPackageMigrations(registry, candidates);
}
