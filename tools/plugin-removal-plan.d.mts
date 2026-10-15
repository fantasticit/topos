export type DependencyKind = 'production' | 'development' | 'optional';

/** 一个工作区包：依赖里只留指向其它工作区包的边。 */
export interface WorkspacePackage {
  readonly name: string;
  readonly dir: string;
  readonly plugin: boolean;
  readonly dependencies: Readonly<Record<string, DependencyKind>>;
}

export interface DependencyEdge {
  readonly from: string;
  readonly to: string;
  readonly kind: DependencyKind;
}

export interface RemovalPlan {
  readonly targets: readonly string[];
  readonly removed: readonly string[];
  readonly removedDirs: readonly string[];
  readonly degraded: readonly DependencyEdge[];
  readonly dangling: readonly DependencyEdge[];
  readonly blockers: readonly DependencyEdge[];
  readonly exempt: readonly DependencyEdge[];
  readonly errors: readonly string[];
}

export interface RemovalPolicy {
  readonly closure?: boolean;
  readonly platform?: readonly string[];
  readonly exempt?: readonly string[];
}

export interface FailureLocation {
  readonly package?: string | undefined;
  readonly script?: string | undefined;
  readonly line?: string | undefined;
  readonly tail: string;
}

export const PLATFORM_PACKAGES: readonly string[];
export const EXEMPT_PACKAGES: readonly string[];
export const BUNDLES_FILE: string;

export function readWorkspace(root: string): WorkspacePackage[];
export function removalPlan(
  workspace: readonly WorkspacePackage[],
  targets: readonly string[],
  options?: RemovalPolicy,
): RemovalPlan;
export function pruneBundles(
  text: string,
  removed: readonly string[],
  options?: { readonly empty?: boolean },
): string;
export function prunePackageJson(text: string, removed: readonly string[]): string | undefined;
export function pruneAliasSource(
  text: string,
  removed: readonly string[],
  removedDirs: readonly string[],
): { readonly text: string; readonly keys: readonly string[] };
export function isAliasFile(fileName: string): boolean;
export function locateFailure(output: string): FailureLocation;
export function stagedCatalogLeaks(
  catalog: {
    readonly entries?: readonly {
      readonly manifest?: { readonly id?: string };
      readonly dependencyClosure?: readonly string[];
    }[];
  },
  forbidden: readonly string[],
): string[];
