export interface WikiHost {
  workspaceOf(id: string): Promise<{ readonly scope: { readonly root: string } }>;
  readonly platform: {
    isCapabilityEnabled(id: string): Promise<boolean>;
    deleteWorkspaceFile(
      root: string,
      directory: string,
      path: string,
      confirmed: unknown,
    ): Promise<void>;
    renameWorkspaceFile(
      root: string,
      directory: string,
      path: string,
      name: string,
    ): Promise<string>;
  };
}
