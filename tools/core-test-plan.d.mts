import type { TestPlan, WorkspacePackage } from './affected-tests.mjs';

export function selectBdd(changedFiles: readonly string[]): string[];
export function coreVitestPlans(
  changedFiles: readonly string[],
  scopeFiles: readonly string[],
  workspaces: readonly WorkspacePackage[],
): TestPlan[];

export function coreTestPlansForChanges(
  changedFiles: readonly string[],
  scopeFiles: readonly string[],
  workspaces: readonly WorkspacePackage[],
  portable: boolean,
): TestPlan[];
