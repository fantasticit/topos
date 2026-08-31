import type { PluginControlContext, WorkspaceContext } from '@topos/core';
import { artifactLibraryFor } from './runtime.js';
import { searchUserArtifacts } from './user-library.js';
import { ArtifactControlError, optionalString, requiredString } from './control-params.js';
import {
  artifactQueryOf,
  searchAllLibraries,
  searchLibrary,
  explainArtifact,
  retrieveArtifact,
  revealArtifact,
} from './library-control.js';

interface ArtifactHostAdapter {
  readonly userId: string;
  readonly selectedWorkspaceId?: string | null;
  openWorkspace(id: string): Promise<WorkspaceContext>;
  revealPath?(target: string, isFile: boolean): Promise<void>;
}
export async function runArtifactControl(
  context: PluginControlContext,
  method: string,
  params: Readonly<Record<string, unknown>>,
) {
  const host = context.adapters.host as ArtifactHostAdapter;
  if (!host || typeof host.openWorkspace !== 'function' || typeof host.userId !== 'string') {
    throw new ArtifactControlError('PLUGIN_ADAPTER_MISSING', '当前宿主未提供工作区服务。');
  }
  if (method === 'search-all') {
    return searchAllLibraries(
      await searchUserArtifacts(context.process, host.userId, artifactQueryOf(params)),
      (id) => host.openWorkspace(id),
    );
  }
  const workspaceId = optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId;
  if (!workspaceId) {
    throw new ArtifactControlError('NO_WORKSPACE', '尚未选择工作区。请先选择一个工作区后重试。');
  }
  const workspace = await host.openWorkspace(workspaceId);
  const library = artifactLibraryFor(workspace);
  if (method === 'search') {
    return searchLibrary(library, workspace.scope.root, artifactQueryOf(params));
  }
  const id = requiredString(params, 'id');
  if (method === 'explain') {
    return explainArtifact(library, id);
  }
  if (method === 'reveal') {
    return revealArtifact(workspace, id, host.revealPath);
  }
  return retrieveArtifact(library, id, context.process.preview, context.process.blobs);
}
