import type { TestPlan, WorkspacePackage } from './affected-tests.mjs';

export function withBrowserTestPlans(
  plans: readonly TestPlan[],
  workspaces: readonly WorkspacePackage[],
): TestPlan[];
