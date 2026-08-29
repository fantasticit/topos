/** 一次 `existsSync` 探测。用例注入假件，产线走真文件系统。 */
export interface PathProbe {
  readonly exists?: (path: string) => boolean;
}

/** 一组同属一个工作区根的待校验文件，路径相对该根。 */
export interface WorkspaceGroup {
  readonly root: string;
  readonly files: string[];
}

export function workspaceRootOf(filePath: string, options?: PathProbe): string | undefined;

export function groupByWorkspaceRoot(
  paths: readonly string[],
  fallbackRoot: string,
  options?: PathProbe,
): WorkspaceGroup[];

/** 那个工作区自己的 ESLint；装不出来时 `cli` 是 `undefined`（**不借别处那一份**）。 */
export function eslintCliFor(root: string, options?: PathProbe): { readonly cli: string | undefined };
