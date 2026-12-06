import { browseDirectories } from '@/features/workspaces/data/directory-browse-commands.js';
import {
  loadWorkspaceFiles,
  searchWorkspaceFiles,
} from '@/features/workspaces/data/workspace-file-commands.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { WorkspaceService } from '../model/workspaces-service.js';
export function createWorkspaceService(
  bridge: HostBridge | undefined,
): WorkspaceService | undefined {
  if (bridge === undefined) {
    return undefined;
  }
  return {
    loadWorkspaceFiles: (workspaceId) => loadWorkspaceFiles(bridge, workspaceId),
    searchWorkspaceFiles: (workspaceId, query) => searchWorkspaceFiles(bridge, workspaceId, query),
    browseDirectories: (target) => browseDirectories(bridge, target),
  };
}
