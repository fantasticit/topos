import type { WorkspacePackage } from './affected-tests.mjs';

export function configDependenciesOf(repoRoot: string, directory: string): string[];
export function workspacesReferencing(
  paths: readonly string[],
  workspaces: readonly WorkspacePackage[],
): string[];
