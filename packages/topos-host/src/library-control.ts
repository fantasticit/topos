import { saveUploadFor } from './uploads.js';
import { artifactLibraryFor } from '@topos/plugin-artifact';
import { deleteArtifactFile } from './library-rpc.js';
import { thumbnailArtifact } from './library-thumbnail.js';
import { optionalString, requiredString } from './json-rpc.js';
import { failWorkspace, HostError } from './errors.js';
import { grantHtmlPreview } from './html-preview.js';
import type { ToposHost } from './host.js';
import {
  artifactQueryOf,
  explainArtifact,
  libraryPageOf,
  retrieveArtifact,
  retrieveHasUrlField,
  revealArtifact,
  searchLibrary,
  searchQueryOf,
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
    /*
     * **上限在这一侧生效，不是让客户端拉回去再截。**
     *
     * 那一档答过 61,094 行 / 38.5 MB（一条会话下的产物），整份过线本身就是代价——
     * 主线程一次 JSON 解析、一份几万条的数组常驻 React 状态。截在这里省掉的正是它。
     *
     * 回的是信封而不是裸数组：截断之后界面必须说得出"其实有多少件"，否则用户看到的
     * 是产物凭空少了一批。两件事只能一起回，理由全文在 `libraryPageOf`。
     */
    const query = artifactQueryOf(params);
    const rows = await host.searchAllArtifacts(searchQueryOf(query));
    return libraryPageOf(rows, query?.limit);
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
     * **这一次再查只为拿名字，次序不能倒过来。**
     *
     * `retrieveArtifact` 自己按「从未生成／已删除」与「内容已被清理」分两句话报错
     * （`library-rpc.ts`），两句都比下面这一句具体：后者只说"不可用"，前者还说得出
     * "请重新生成一次"。把这道判定挪到它前面，常见路径上的用户就从那两句退回这一句。
     *
     * 省不掉它是因为 `payload` 不带名字（只有 `bytes` 与 `mediaType`），而附件要用
     * 原名落盘。
     *
     * **只有 `missing` 才失败**——这一支此前写的是"不是 available 就失败"，而
     * `cleaned` 那一档**带着 `entry`**（`tombstone.ts`），名字取得到，字节也已经在上一行
     * 拿到手里。也就是说：两次查询之间恰好被清理时，手上什么都不缺，却会甩给用户一句
     * 「请刷新文件列表后重试」——刷新不会让它回来，而它此刻就在内存里。
     * 真正无路可走的只有 `missing`：`entry` 整个没了，原名无处可取。
     */
    const lookup = await library.get(id);
    if (lookup.kind === 'missing') {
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
  if (method === 'library.thumbnail') {
    /*
     * **缩略图与原件是两条方法**：这一条回几十 KB，`library.retrieve` 回整份原件
     * （现场那张 1.9 MB 的截图）。转录一屏可能有十几张图，走错一条就是把那笔账
     * 原样搬进 webview——而它正是这一屏要修的毛病。
     */
    return thumbnailArtifact(
      artifactLibraryFor(workspace),
      id,
      workspace.process.preview,
      workspace.process.blobs,
    );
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
  const mediaType = payload.mediaType.split(';', 1)[0]?.trim().toLowerCase();
  const html = mediaType === 'text/html' || /\.html?$/iu.test(payload.name ?? '');
  return html
    ? {
        ...payload,
        htmlPreviewToken: grantHtmlPreview(
          host,
          Buffer.from(payload.bytes, 'base64').toString('utf8'),
        ),
      }
    : payload;
}
