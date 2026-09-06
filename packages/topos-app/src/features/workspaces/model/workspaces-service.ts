import type { WorkspaceFileListing } from '@/features/workspaces/model/workspace-files.js';
export interface WorkspaceService {
  readonly loadWorkspaceFiles: (workspaceId: string) => Promise<WorkspaceFileListing>;
}
