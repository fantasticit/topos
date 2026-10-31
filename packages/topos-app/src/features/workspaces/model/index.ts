export {
  NO_DIRECTORIES,
  type BrowsedDirectory,
  type DirectoryListing,
} from '@/features/workspaces/model/directory-browse.js';
export {
  NO_WORKSPACE_FILES,
  isReferenceableId,
  unreferenceableCount,
  type WorkspaceFileRow,
} from '@/features/workspaces/model/workspace-files.js';
export {
  workspaceIdFromName,
  workspaceIdFromPath,
} from '@/features/workspaces/model/workspace-id.js';
export type { WorkspaceService } from '@/features/workspaces/model/workspaces-service.js';
export type {
  WorkspaceBrowserPort,
  WorkspaceFileOpenRequest,
} from '@/features/workspaces/model/workspace-browser.js';
export {
  classifyWorkspaceReference,
  type WorkspaceReference,
} from '@/features/workspaces/model/workspace-file-reference.js';
