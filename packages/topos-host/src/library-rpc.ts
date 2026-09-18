import { deleteWorkspaceFile } from './file-mutations.js';
import path from 'node:path';
import { DEFAULT_OUTPUT_DIRNAME } from '@topos/core';
import type { BlobStore, PreviewSeam, WorkspaceContext } from '@topos/core';
import {
  explainLookup,
  isArtifactKind,
  type ArtifactEntry,
  type ArtifactLibrary,
  type ArtifactQuery,
  type UserArtifactEntry,
} from '@topos/plugin-artifact';

import { existsSync, statSync } from 'node:fs';

import { HostError } from './errors.js';
import { optionalCount, optionalString } from './json-rpc.js';
import { deliveredPathOf, revealCommandOf, revealPath, revealTargetOf } from './reveal.js';
import { artifactLibraryFor } from '@topos/plugin-artifact';

/**
 * 「交付目录里那个文件还在不在」。**三态，`undefined` 是其中一态。**
 *
 * 资料库的索引在 `<ws>/library`、内容在进程级对象库，两者都不在工作区的交付目录下。
 * 用户在文件管理器里删掉 `out/` **不产生任何事件**——于是列举照旧、取回照旧，而页面
 * 对此一个字都说不出来（实测原话：「out 删光了，还有内容」）。产物是快照这一条是
 * 设计，不能改；错的是没有任何一处在对账。对账的最小形态就在这里：列举时问一句盘。
 *
 * 代价量过：3000 行 3000 次 `existsSync` 是 7.8 毫秒，比同一份数据在界面上的渲染
 * （1.5 秒）小两个数量级。「对账太贵」这个担心是假的，贵的地方在别处。
 *
 * **说不出落点时返回 `undefined`，不返回 `false`**：残骸（`recovered`）与越界的名字
 * 都没有答案，把它们塌进"没了"就是把一件其实还在的东西说成不在，而用户没有任何
 * 办法分辨。工作区根未知时同理——那说明调用方压根没提供对账依据。
 */
function deliveredStateOf(
  workspaceRoot: string | undefined,
  entry: ArtifactEntry,
): boolean | undefined {
  if (workspaceRoot === undefined) {
    return undefined;
  }
  const target = deliveredPathOf(workspaceRoot, entry.artifact);
  return target === undefined ? undefined : existsSync(target);
}

/**
 * 一条产物在**线上**的形状。
 *
 * 单空间与跨空间两档共用它——形状不同的话，客户端要为"当前空间"和"所有空间"各写
 * 一套解析，而它们展示的是同一种东西。多出来的那一套迟早只更新一半：某天给产物
 * 加个字段，总览里就少一列，且没有任何地方会报错。
 */
export function artifactRowOf(entry: ArtifactEntry, workspaceRoot?: string | undefined) {
  const delivered = deliveredStateOf(workspaceRoot, entry);
  return {
    // 说不出来时这个字段整个缺席：可缺省与「回一个 false」不是一回事，见上。
    ...(delivered === undefined ? {} : { delivered }),
    ...(entry.artifact.origin.sourcePath === undefined ? {} : { canDeleteFile: false }),
    id: entry.artifact.id,
    name: entry.artifact.name,
    kind: entry.artifact.kind,
    status: entry.status,
    bytes: entry.artifact.bytes,
    createdAt: entry.artifact.createdAt,
    mediaType: entry.artifact.mediaType,
    sessionId: entry.artifact.origin.sessionId,
    runId: entry.artifact.origin.runId,
    /*
     * **摘要要上线**：界面靠它折叠「同一份字节两条记录」的历史残渣
     * （收录与显式发布各写了一条，名字还不同）。产生重复的那条路已经修了，
     * 但只追加的索引不会因为今天修了 bug 就把昨天写下的东西抹掉。
     */
    digest: entry.artifact.digest,
  };
}

/**
 * **交付目录里已经没有的那些，不列出去。**
 *
 * 这一条推翻了当初的裁决（`openspec/changes/topos-pluggable-core/tasks.md` 里
 * 「没有隐藏"盘上没了"的行」那一段），是用户看过那一页之后拍的板：标一句
 * 「交付目录中已不存在」还留在表里，对他来说只是一屏他已经删掉的东西。
 *
 * **代价是明的，他知道并接受**：记录仍在索引里、内容仍在对象库里、`library.retrieve`
 * 按 id 照样取得回——但界面上从此没有任何入口能碰到它们。
 *
 * **只滤第二态。** 三态是「还在 / 没了 / 说不出来」，最后一态（残骸、越界的名字、
 * 拿不到工作区根）字段整个缺席。把缺席也滤掉，一件其实还躺在盘上的东西会凭空消失，
 * 而用户没有任何办法分辨，也没有任何一处会报错。
 */
function listable<T extends { readonly delivered?: boolean }>(rows: readonly T[]): T[] {
  return rows.filter((row) => row.delivered !== false);
}

export async function searchLibrary(
  library: ArtifactLibrary,
  workspaceRoot?: string | undefined,
  query?: ArtifactQuery,
) {
  return listable(
    (await library.search(query)).map((entry) => artifactRowOf(entry, workspaceRoot)),
  );
}

/**
 * 控制面参数 → 资料库查询。一格都不给就是「全部」——调用方应**省略**那个字段，
 * 而不是传空串（`optionalString` 会把它当成非法参数拒掉）。
 *
 * ## `sessionId` 这一格是干什么的
 *
 * 界面开场从前无条件拉一次全量，只为给转录与输入区填「当前这条会话产出了什么」。
 * 实测一台真实机器上那一次应答是 **32532 行、13.4 MB**——一次 JSON 解析、一份进
 * React 状态的三万条数组，全为了显示其中几条。带上会话之后那一问答的是几条。
 *
 * （数字之所以这么大，是因为约定输出目录**递归全收**：模型在 `out/` 里跑了个前端
 * 工程，一次构建就把 `dist/` 与依赖整个灌了进来。那是收录侧的口径问题，与这里无关。）
 *
 * ## 为什么每一格都要在这里补一笔
 *
 * 这是**逐字段白名单**：`ArtifactQuery` 早就认得 `sessionId`，断的一直是这一关。
 * 漏一格的形态是调用方老老实实带上了参数、检索层也认得它，中间这一关把它扔掉，
 * 而**两头各自的用例都是绿的**——答出来的仍是三万行，且不报任何错。
 */
export function artifactQueryOf(params: Record<string, unknown>): ArtifactQuery | undefined {
  const kindRaw = optionalString(params, 'kind');
  if (kindRaw !== undefined && !isArtifactKind(kindRaw)) {
    throw new HostError('INVALID_PARAMS', 'kind 不是合法产物类型。', { rpcCode: -32602 });
  }
  const sessionId = optionalString(params, 'sessionId');
  const limit = optionalCount(params, 'limit');
  if (kindRaw === undefined && sessionId === undefined && limit === undefined) {
    return undefined;
  }
  return {
    ...(kindRaw === undefined ? {} : { kind: kindRaw }),
    ...(sessionId === undefined ? {} : { sessionId }),
    ...(limit === undefined ? {} : { limit }),
  };
}

/**
 * 检索这一步该用的条件：**把 `limit` 摘掉**。
 *
 * `limit` 不是筛选条件，是"回多少行"。跨空间那一档要先把每个工作区的结果并起来、
 * 全局按时间倒序排一遍，才谈得上"最近 N 件"；把它下发到每个工作区，得到的是
 * "每个空间各自最近 N 件"——空间一多，答出来的行数比上限还大，而排序是错的。
 *
 * **总数也会跟着错**：分片截断之后没有任何一处还说得出"其实有多少件"，而界面上那句
 * 「共 N 件，此处显示最近 M 件」正是靠它。少了它，降级就变成静默少显示。
 */
export function searchQueryOf(query: ArtifactQuery | undefined): ArtifactQuery | undefined {
  if (query === undefined || query.limit === undefined) {
    return query;
  }
  const rest = Object.fromEntries(
    Object.entries(query).filter(([field]) => field !== 'limit'),
  ) as ArtifactQuery;
  return Object.keys(rest).length === 0 ? undefined : rest;
}

/**
 * 一页产物：**行 + 这一档一共有多少件**。
 *
 * ## 为什么必须是信封，不能只回一个数组
 *
 * 实测事故：一条会话下面躺着 61,094 件产物（一次任务把 74,349 个文件的构建产物树
 * 放进了交付目录），`library.search-all { sessionId }` 答出 **38.5 MB**，整份进
 * webview、进 React 状态——打开那条会话就是白屏。
 *
 * 上限因此必须在**这一侧**生效：拉回去再截等于那 38.5 MB 已经过了线，代价一分没省。
 * 而截断之后界面必须说得出"其实有多少件"，否则用户看到的是产物凭空少了一批
 * （`rules/user-facing-copy.md`：静默降级不可接受）。这两件事只能一起回，
 * 于是形状是信封。
 *
 * ## 总数数的是「这一档本来会列出来的」
 *
 * 也就是过完 `listable`（交付目录里已经没有的那些不列）之后的数。用列举前的原始条数
 * 会得到一个用户在任何一页上都数不出来的数字。
 */
export interface LibraryPage<T> {
  readonly items: readonly T[];
  readonly total: number;
}

/**
 * 全局按创建时间倒序取前 `limit` 行。
 *
 * **排序在截断之前，且是全局的**：跨空间那一档的行是按工作区一段一段接起来的
 * （`searchUserArtifacts` 的 `flat()`），不排就截，取到的是"第一个工作区的最近 N 件"，
 * 而用户问的是"我最近产出了什么"。
 *
 * 不给上限即整份回去，`total` 与行数相等——老调用方与命令行那条路逐字不变。
 */
export function libraryPageOf<T extends { readonly createdAt: number }>(
  rows: readonly T[],
  limit: number | undefined,
): LibraryPage<T> {
  if (limit === undefined) {
    return { items: rows, total: rows.length };
  }
  const ordered = [...rows].sort((left, right) => right.createdAt - left.createdAt);
  return { items: ordered.slice(0, limit), total: rows.length };
}

/**
 * 跨空间那一档：同一种形状，**只多一个出处**。
 *
 * 工作区根按出处逐个问调用方要（`rootOf`）：对账要拿这个空间自己的交付目录去比，
 * 拿错一个空间的根，答出来的"还在不在"就是别人家的事实。问不出来的那个空间
 * **这一位缺席**，不当成"没了"——**桌面端那一页走的正是这一档**，
 * 只给单空间那条接对账等于用户实际看的那一页一个字都不说。
 */
export function userArtifactRowsOf(
  entries: readonly UserArtifactEntry[],
  rootOf?: ((workspaceId: string) => string | undefined) | undefined,
) {
  // 与单空间那一档同一个 `listable`：两条路对同一件产物给出相反的答案，
  // 是本仓踩过好几次的那种分叉。
  return listable(
    entries.map((entry) => ({
      ...artifactRowOf(entry, rootOf?.(entry.workspaceId)),
      workspaceId: entry.workspaceId,
    })),
  );
}

/**
 * 跨空间那一档的完整一步：先按出处把工作区根取齐，再逐行对账。
 *
 * **根按出现过的工作空间取一次，不是按行取一次**：同一个空间里几千件产物问几千遍，
 * 每一遍都是同一个答案。取根这件事本身可能要开工作空间，那是这条路上唯一贵的一步。
 *
 * 收的是"怎么开一个工作空间"而不是"根在哪"：**打不开的处置写在这里，只写一遍**。
 * 交给调用方去 catch，迟早会有一个调用方忘了，而忘了的形态是整份总览塌掉——
 * 一个空间坏了不该让用户看不到其余空间里的东西。
 */
export async function searchAllLibraries(
  entries: readonly UserArtifactEntry[],
  open: (workspaceId: string) => Promise<WorkspaceContext>,
) {
  const roots = new Map<string, string | undefined>();
  for (const workspaceId of new Set(entries.map((entry) => entry.workspaceId))) {
    const root = await open(workspaceId).then(
      (workspace) => workspace.scope.root,
      () => undefined,
    );
    roots.set(workspaceId, root);
  }
  return userArtifactRowsOf(entries, (workspaceId) => roots.get(workspaceId));
}

export async function explainArtifact(library: ArtifactLibrary, id: string) {
  const lookup = await library.get(id);
  return { lookup, explanation: explainLookup(lookup) };
}

/**
 * 「这件产物此刻取得到吗」。**两句话各说各的，只写在这一处。**
 *
 * 取原件与取缩略图是两条方法（载荷量级差一个数量级），但"取不到"的两种成因是同一件
 * 事：从未生成／已删除，与内容已被清理。两处各抄一遍的下场是其中一处哪天改了措辞，
 * 同一件事在界面上出现两种说法，而没有任何一处说得出为什么。
 */
export async function lookupAvailableArtifact(library: ArtifactLibrary, id: string) {
  const lookup = await library.get(id);
  if (lookup.kind === 'missing') {
    throw new HostError(
      'LIBRARY_MISSING',
      '资料库中没有这件产物，它可能从未生成或已被删除。请在「资料库」中确认后重试。',
      { rpcCode: -32004 },
    );
  }
  if (lookup.kind === 'cleaned') {
    throw new HostError(
      'LIBRARY_CLEANED',
      '这件产物的内容已被清理，无法取回；「资料库」中仅保留它的记录。请重新生成一次。',
      { rpcCode: -32005 },
    );
  }
  return lookup;
}

export async function retrieveArtifact(
  library: ArtifactLibrary,
  id: string,
  preview?: PreviewSeam | undefined,
  blobs?: Pick<BlobStore, 'get'> | undefined,
) {
  const lookup = await lookupAvailableArtifact(library, id);
  if (preview !== undefined && blobs !== undefined) {
    const generated = await preview.preview(lookup.entry.artifact);
    const resource = generated.preview?.resource;
    if (resource !== undefined) {
      try {
        const bytes = await blobs.get(resource.locator);
        return {
          name: lookup.entry.artifact.name,
          bytes: Buffer.from(bytes).toString('base64'),
          mediaType: resource.mediaType,
        };
      } catch {
        // 派生预览是可选缓存；它丢失或损坏时，原始产物仍然必须能取回。
      }
    }
  }
  const bytes = await library.fetch(id);
  return {
    name: lookup.entry.artifact.name,
    bytes: Buffer.from(bytes).toString('base64'),
    mediaType: lookup.entry.artifact.mediaType,
  };
}

export function retrieveHasUrlField(payload: Readonly<Record<string, unknown>>): boolean {
  return Object.keys(payload).some((key) => /url/i.test(key));
}

/**
 * 在系统文件管理器里揭示这件产物**来自的那个文件**。
 *
 * 路径由宿主自己算（`revealTargetOf`），**不由客户端传**：界面传路径等于把
 * 「揭示任意路径」这个能力交给渲染层，而它只该说得出「哪一件产物」。
 *
 * 揭示不到具体文件时退到工作区根——那仍然是一次有用的操作（用户看得到自己的
 * 工作区在哪），比报一句「找不到」强。
 */
export async function revealArtifact(
  workspace: WorkspaceContext,
  id: string,
  platform: string = process.platform,
): Promise<{ path: string; selected: boolean }> {
  const lookup = await artifactLibraryFor(workspace).get(id);
  if (lookup.kind === 'missing') {
    throw new HostError(
      'LIBRARY_MISSING',
      '资料库中没有这件产物，它可能从未生成或已被删除。请在「资料库」中确认后重试。',
      { rpcCode: -32004 },
    );
  }
  const root = workspace.scope.root;
  const target = revealTargetOf(root, lookup.entry.artifact);
  // 源文件可能早被删了（产物是快照，原文件不受它保护）：退到工作区根。
  const exists = existsSync(target);
  const finalTarget = exists ? target : root;
  const isFile = exists && statSync(finalTarget).isFile();
  const command = revealCommandOf(platform, finalTarget, isFile);
  if (command === undefined) {
    throw new HostError(
      'REVEAL_UNSUPPORTED',
      `当前平台（${platform}）没有可用的文件管理器调用方式，无法打开所在位置。` +
        '请手动前往该工作区目录查看。',
    );
  }
  await revealPath(command);
  return { path: finalTarget, selected: isFile };
}

export async function deleteArtifactFile(
  workspace: WorkspaceContext,
  id: string,
  confirmed: unknown,
): Promise<void> {
  const lookup = await artifactLibraryFor(workspace).get(id);
  if (lookup.kind === 'missing') {
    throw new HostError('LIBRARY_MISSING', '资料记录不存在，无法删除。请刷新资料库后重试。');
  }
  const target = deliveredPathOf(workspace.scope.root, lookup.entry.artifact);
  if (lookup.entry.artifact.origin.sourcePath !== undefined) {
    throw new HostError(
      'DELETE_EXTERNAL_FILE',
      '文件保留在外部执行目录，请通过打开位置管理源文件。',
    );
  }
  if (target === undefined) {
    throw new HostError('DELETE_NO_FILE', '这份资料没有可定位的工作区文件。请在文件管理器中检查。');
  }
  const directory = path.join(workspace.scope.root, DEFAULT_OUTPUT_DIRNAME);
  await deleteWorkspaceFile(
    workspace.scope.root,
    DEFAULT_OUTPUT_DIRNAME,
    path.relative(directory, target).split(path.sep).join('/'),
    confirmed,
  );
}
