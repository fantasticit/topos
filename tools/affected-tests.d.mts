export interface WorkspacePackage {
  readonly name: string;
  readonly directory: string;
  readonly absoluteDirectory?: string;
  readonly runtimeDependencies: readonly string[];
  readonly testDependencies: readonly string[];
  readonly sourceAuditDependencies?: readonly string[];
  readonly scripts: readonly string[];
  /** 包内 `tsconfig.build.json` 自己声明了 `compilerOptions.paths`，构建不读 `tsconfig.json` 里的别名。 */
  /** 本包配置文件 import / extends 的其它包配置（仓库相对路径）；被引用方一改，本包跟着进计划。 */
  readonly configDependencies?: readonly string[];
  readonly buildOverridesPaths?: boolean;
  /** 本次推送里 `tsconfig.json` 只改了 `compilerOptions.paths`（由推送流程比对得出）。 */
  readonly tsconfigPathsOnly?: boolean;
}

export interface PushUpdate {
  readonly localRef: string;
  readonly localSha: string;
  readonly remoteRef: string;
  readonly remoteSha: string;
}

export interface TestPlan {
  readonly script:
    | 'lint'
    | 'test'
    | 'test:coverage'
    | 'test:portable'
    | 'test:desktop'
    | 'test:audit'
    | 'test:files'
    | 'test:browser'
    | 'test:bdd'
    | 'typecheck';
  readonly packages: string[];
  readonly tests?: string[];
}

export interface AffectedTestRun {
  readonly files: string[];
  readonly affected: string[];
  readonly plans: TestPlan[];
}

export function parsePushUpdates(input: string): PushUpdate[];
export function scrubGitRepositoryEnvironment(
  environment: Record<string, string | undefined>,
): Record<string, string | undefined>;
export function withoutGitRepositoryEnvironment(
  environment: Readonly<Record<string, string | undefined>>,
): Record<string, string | undefined>;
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
  coverageNames: readonly string[],
): TestPlan[];
export function onlyPortableManifestScriptsChanged(before: string, after: string): boolean;
export function longCoverageScopeProblem(
  files: readonly string[],
  workspaces: readonly WorkspacePackage[],
): string | null;
export function testPlansForChanges(
  files: readonly string[],
  names: readonly string[],
  workspaces: readonly WorkspacePackage[],
  portableManifestOnly: boolean,
): TestPlan[];
export function nativeWindowsTestPlansForChanges(
  files: readonly string[],
  names: readonly string[],
  workspaces: readonly WorkspacePackage[],
  portableManifestOnly?: boolean,
  coverage?: { vitest?: readonly TestPlan[]; coveredFiles?: readonly string[] },
): TestPlan[];
export function pnpmArgsForPlan(plan: TestPlan): string[];
export function pnpmBatchesForPlan(plan: TestPlan, platform?: string): string[][];
export function runPlan(
  plan: TestPlan,
  repoRoot: string,
  invoke?: (root: string, args: string[], stdio: string) => { status: number | null },
  platform?: string,
): void;
export function loadWorkspacePackages(repoRoot: string): WorkspacePackage[];
export function changedFilesForPush(
  updates: readonly PushUpdate[],
  repoRoot: string,
  remoteName: string,
): string[];
export function runAffectedTestsForPush(
  input: string,
  repoRoot: string,
  remoteName: string,
  executePlan?: (plan: TestPlan, repoRoot: string) => void,
  write?: (message: string) => void,
  mode?: 'full' | 'native-windows' | 'core',
): AffectedTestRun;
/** 整包回归表里重复了的项。`new Set` 对重复是静默去重，所以判据必须在构造之前。 */
export function duplicatedCoverageFiles(entries: readonly string[]): string[];
/** 登记表里重复了的键。`new Map` 对重复键是后来者胜且无声，所以判据必须在构造之前。 */
export function duplicatedTargetKeys(
  entries: readonly (readonly [string, readonly string[]])[],
): string[];

export function lockfileWorkspaceFiles(
  before: string | null,
  after: string | null,
  workspaces: readonly WorkspacePackage[],
): string[] | null;

/**
 * 根清单只新增了脚本时返回新增名，连同直接或间接调用它们的根脚本；已有脚本被改写或删除、
 * 新增名不是带命名空间冒号的普通名、根脚本按正则或通配批量调用、其它字段有变化或无法解析时返回 null。
 */
export function rootScriptChanges(before: string, after: string): string[] | null;

/** 在提交 `sha` 的工作区目录里按字面量查找脚本名，返回引用它们的工作区清单路径；查找出错时返回 null。 */
export function workspacesReferencingScripts(
  repoRoot: string,
  sha: string,
  names: readonly string[],
  workspaces: readonly Pick<WorkspacePackage, 'directory'>[],
): string[] | null;

/** 根清单只新增了可缩小的脚本时换成引用这些脚本的工作区清单；任一推送缩不了时原样返回。 */
export function scopeRootManifestForPush(
  files: readonly string[],
  updates: readonly PushUpdate[],
  repoRoot: string,
  remoteName: string,
  workspaces: readonly Pick<WorkspacePackage, 'directory'>[],
): string[];

export function onlyPathsChanged(before: string | null, after: string | null): boolean;

export function withTsconfigPathsOnly(
  files: readonly string[],
  workspaces: readonly WorkspacePackage[],
  updates: readonly PushUpdate[],
  repoRoot: string,
  remoteName: string,
): WorkspacePackage[];

export function coreTestPlansForChanges(
  files: readonly string[],
  scopeFiles: readonly string[],
  workspaces: readonly WorkspacePackage[],
  portableManifestOnly: boolean,
  platform?: string,
): TestPlan[];
