export const STAMP_VERSION: number;

export function hashValues(value: unknown): string;
export function gitVisibleFiles(repoRoot: string, pathspecs: readonly string[]): string[];
export function hashFileList(base: string, relatives: readonly string[]): Promise<string>;
export function hashOutputs(entries: readonly string[]): Promise<string>;
export function hashOptionalOutputs(entries: readonly string[]): Promise<string>;

export interface WorkspaceNode {
  readonly dir: string;
  readonly manifest: Record<string, unknown>;
}
export function workspaceGraph(repoRoot: string): Map<string, WorkspaceNode>;
export function workspaceClosure(
  graph: ReadonlyMap<string, WorkspaceNode>,
  roots: readonly string[],
): string[];

export const SHARED_BUILD_PATHSPECS: readonly string[];
export function installStateDigest(root: string): Promise<string>;
export function workspaceBuildInputs(
  root: string,
  roots: readonly string[],
  extraPathspecs?: readonly string[],
  options?: { readonly dependencyDists?: boolean },
): Promise<string>;
export function closureDists(root: string, roots: readonly string[]): string[];

export interface CachedStepOptions {
  readonly name: string;
  readonly stampFile: string;
  readonly inputs: () => Promise<string> | string;
  readonly outputs: () => readonly string[];
  readonly build: () => Promise<unknown> | unknown;
  readonly force?: boolean;
  readonly log?: (line: string) => void;
}

export interface CachedStepResult {
  readonly reused: boolean;
  readonly input: string | undefined;
  readonly output: string | undefined;
}

export function cachedStep(options: CachedStepOptions): Promise<CachedStepResult>;

export function rebuildRequested(
  argv?: readonly string[],
  env?: Readonly<Record<string, string | undefined>>,
): boolean;
