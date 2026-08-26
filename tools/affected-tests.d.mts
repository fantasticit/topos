export interface WorkspacePackage {
  readonly name: string;
  readonly directory: string;
  readonly runtimeDependencies: readonly string[];
  readonly testDependencies: readonly string[];
  readonly scripts: readonly string[];
}

export interface PushUpdate {
  readonly localRef: string;
  readonly localSha: string;
  readonly remoteRef: string;
  readonly remoteSha: string;
}

export interface TestPlan {
  readonly script: 'test' | 'test:coverage';
  readonly packages: string[];
}

export function parsePushUpdates(input: string): PushUpdate[];
export function pushContextProblem(
  localCommits: readonly string[],
  headSha: string,
  worktreeStatus: string,
): string | null;
export function affectedWorkspaceNames(
  files: readonly string[],
  workspaces: readonly WorkspacePackage[],
): string[];
export function testPlansFor(
  names: readonly string[],
  workspaces: readonly WorkspacePackage[],
): TestPlan[];
export function loadWorkspacePackages(repoRoot: string): WorkspacePackage[];
export function changedFilesForPush(
  updates: readonly PushUpdate[],
  repoRoot: string,
  remoteName: string,
): string[];
