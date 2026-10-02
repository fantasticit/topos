import type { PluginWorkspaceAccess } from '@topos/plugin-node-api';

import { deleteWorkspaceFile, renameWorkspaceFile } from './file-mutations.js';
import type { ToposHost } from './host.js';
import { saveUploadFor } from './uploads.js';

/** 宿主只实现通用工作区边界；目录与业务语义仍由调用它的插件拥有。 */
export function createPluginWorkspaceAccess(host: ToposHost): PluginWorkspaceAccess {
  const rootOf = async (workspaceId: string): Promise<string> =>
    (await host.workspaceOf(workspaceId)).scope.root;
  const access: PluginWorkspaceAccess = {
    list: () => host.listWorkspaces(),
    rootOf,
    contextOf: (workspaceId) => host.workspaceOf(workspaceId),
    saveFile: (workspaceId, name, contentBase64) =>
      saveUploadFor(host, workspaceId, name, contentBase64),
    async deleteFile(workspaceId, directory, path, confirmed): Promise<void> {
      await deleteWorkspaceFile(await rootOf(workspaceId), directory, path, confirmed);
    },
    async renameFile(workspaceId, directory, path, name): Promise<string> {
      return renameWorkspaceFile(await rootOf(workspaceId), directory, path, name);
    },
  };
  return Object.freeze(access);
}
