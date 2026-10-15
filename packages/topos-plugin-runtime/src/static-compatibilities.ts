import type { BundledExecutablePluginCandidate } from './candidate-pipeline.js';
import type { PluginContributionRegistry } from './contribution-registry.js';
import { registerStaticExpertPackageMigrations } from './expert-package-migrations.js';

export function registerStaticCompatibilities(
  registry: PluginContributionRegistry,
  candidates: readonly BundledExecutablePluginCandidate[],
): () => void {
  return registerStaticExpertPackageMigrations(registry, candidates);
}
