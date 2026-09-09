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
    /*
     * **这一次再查是为了拿名字，顺带守一个窄窗口——次序不能倒过来。**
     *
     * `retrieveArtifact` 自己按「从未生成／已删除」与「内容已被清理」分两句话报错
     * （`library-rpc.ts`），两句都比下面这一句具体：后者只说"不可用"，前者还说得出
     * "请重新生成一次"。把这道判定挪到它前面，常见路径上的用户就从那两句退回这一句。
     *
     * 那它还留着做什么：`payload` 不带名字（只有 `bytes` 与 `mediaType`），
     * 而附件要用原名落盘，所以这一次查询本来就省不掉；既然查了，就顺手守住两次查询
     * **之间**被清理掉的那个窄窗口——这一支只在那时候走得到。
     */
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
