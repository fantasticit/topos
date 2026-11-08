export interface WorkspaceBrowserEntry {
  readonly name: string;
  readonly path: string;
  readonly kind: 'directory' | 'file' | 'link' | 'other';
}

export interface WorkspaceBrowserListing {
  readonly entries: readonly WorkspaceBrowserEntry[];
  readonly nextOffset: number | null;
}

export interface WorkspaceBrowserPort {
  list(workspaceId: string, path: string, offset: number): Promise<WorkspaceBrowserListing>;
  read(
    workspaceId: string,
    path: string,
    signal?: AbortSignal,
    options?: { readonly singleChunk?: boolean },
  ): Promise<{
    readonly name?: string;
    readonly mediaType: string;
    readonly bytes: string;
    readonly mediaPreviewUrl?: string;
    readonly mediaPreviewToken?: string;
    readonly revision: string;
  }>;
  revision(workspaceId: string, path: string): Promise<string | null>;
  release?(token: string): Promise<void>;
}

/** 「在工作区文件里打开这个路径」：序号递增，同一路径连点两次也会重新打开。 */
export interface WorkspaceFileOpenRequest {
  readonly path: string;
  readonly seq: number;
}
