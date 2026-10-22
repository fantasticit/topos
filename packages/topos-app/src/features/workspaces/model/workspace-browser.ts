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
