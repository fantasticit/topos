import { saveUploadFor } from './uploads.js';
import { artifactLibraryFor } from '@topos/plugin-artifact';
import { deleteArtifactFile } from './library-rpc.js';
import { optionalString, requiredString } from './json-rpc.js';
import { failWorkspace, HostError } from './errors.js';
import type { ToposHost } from './host.js';
import {
  artifactQueryOf,
  explainArtifact,
  retrieveArtifact,
  retrieveHasUrlField,
  revealArtifact,
  searchLibrary,
} from './library-rpc.js';

export async function handleLibrary(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  /*
   * **跨工作空间那一档在取工作区之前分流。**
   *
   * 它问的是"这个用户做过什么"，与当前选中哪个工作空间无关；先去 `workspaceOf`
   * 会让一个没选过工作区的客户端拿到 `NO_WORKSPACE`，而它要的东西本来就不属于
   * 任何单个工作区。
   */
  if (method === 'library.search-all') {
    return host.searchAllArtifacts(artifactQueryOf(params));
  }
  const workspace = await host.workspaceOf(
    optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId ?? failWorkspace(),
  );
  if (method === 'library.search') {
    // 工作区根一起递进去：没有它就答不出「交付目录里那个文件还在不在」。
    return searchLibrary(artifactLibraryFor(workspace), workspace.scope.root);
  }
  const id = requiredString(params, 'id');
  if (method === 'library.explain') {
    return explainArtifact(artifactLibraryFor(workspace), id);
  }
  if (method === 'library.delete') {
    await deleteArtifactFile(workspace, id, params.confirmed);
    return { deleted: true };
  }
  if (method === 'library.reveal') {
    return revealArtifact(workspace, id);
  }
  if (method === 'library.attach') {
    const library = artifactLibraryFor(workspace);
    // 附件取原始快照，不能复用可能返回派生预览的展示路径。
    const payload = await retrieveArtifact(library, id);
    const lookup = await library.get(id);
    if (lookup.kind !== 'available') {
      throw new HostError('LIBRARY_MISSING', '文件已不可用，请刷新文件列表后重试。');
    }
    const saved = await saveUploadFor(
      host,
      requiredString(params, 'targetWorkspaceId'),
      lookup.entry.artifact.name,
      payload.bytes,
    );
    return { path: saved.path };
  }
  const payload = await retrieveArtifact(
    artifactLibraryFor(workspace),
    id,
    workspace.process.preview,
    workspace.process.blobs,
  );
  if (retrieveHasUrlField(payload)) {
    throw new HostError('CONTRACT', '取回契约不得含 URL 字段。');
  }
  return payload;
}
