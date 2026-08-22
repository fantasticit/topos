import type { WorkspaceContext } from '@topos/core';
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
import { optionalString } from './json-rpc.js';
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
    id: entry.artifact.id,
    name: entry.artifact.name,
    kind: entry.artifact.kind,
    status: entry.status,
    bytes: entry.artifact.bytes,
    createdAt: entry.artifact.createdAt,
    mediaType: entry.artifact.mediaType,
    sessionId: entry.artifact.origin.sessionId,
    /*
     * **摘要要上线**：界面靠它折叠「同一份字节两条记录」的历史残渣
     * （收录与显式发布各写了一条，名字还不同）。产生重复的那条路已经修了，
     * 但只追加的索引不会因为今天修了 bug 就把昨天写下的东西抹掉。
     */
    digest: entry.artifact.digest,
  };
}

export async function searchLibrary(
  library: ArtifactLibrary,
  workspaceRoot?: string | undefined,
  query?: ArtifactQuery,
) {
  return (await library.search(query)).map((entry) => artifactRowOf(entry, workspaceRoot));
}

/**
 * 控制面参数 → 资料库查询。没给 kind 就是「全部」——调用方应省略这个字段，
 * 而不是传空串（`optionalString` 会把它当成非法参数拒掉）。
 */
export function artifactQueryOf(params: Record<string, unknown>): ArtifactQuery | undefined {
  const kindRaw = optionalString(params, 'kind');
  if (kindRaw === undefined) {
    return undefined;
  }
  if (!isArtifactKind(kindRaw)) {
    throw new HostError('INVALID_PARAMS', 'kind 不是合法产物类型。', { rpcCode: -32602 });
  }
  return { kind: kindRaw };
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
  return entries.map((entry) => ({
    ...artifactRowOf(entry, rootOf?.(entry.workspaceId)),
    workspaceId: entry.workspaceId,
  }));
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

export async function retrieveArtifact(library: ArtifactLibrary, id: string) {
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
  const bytes = await library.fetch(id);
  return {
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
