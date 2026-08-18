import {
  explainLookup,
  isArtifactKind,
  type WorkspaceContext,
  type ArtifactEntry,
  type ArtifactLibrary,
  type ArtifactQuery,
  type UserArtifactEntry,
} from '@topos/core';

import { existsSync, statSync } from 'node:fs';

import { HostError } from './errors.js';
import { optionalString } from './json-rpc.js';
import { revealCommandOf, revealPath, revealTargetOf } from './reveal.js';

/**
 * 一条产物在**线上**的形状。
 *
 * 单空间与跨空间两档共用它——形状不同的话，客户端要为"当前空间"和"所有空间"各写
 * 一套解析，而它们展示的是同一种东西。多出来的那一套迟早只更新一半：某天给产物
 * 加个字段，总览里就少一列，且没有任何地方会报错。
 */
export function artifactRowOf(entry: ArtifactEntry) {
  return {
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

export async function searchLibrary(library: ArtifactLibrary, query?: ArtifactQuery) {
  return (await library.search(query)).map(artifactRowOf);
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

/** 跨空间那一档：同一种形状，**只多一个出处**。 */
export function userArtifactRowsOf(entries: readonly UserArtifactEntry[]) {
  return entries.map((entry) => ({ ...artifactRowOf(entry), workspaceId: entry.workspaceId }));
}

export async function explainArtifact(library: ArtifactLibrary, id: string) {
  const lookup = await library.get(id);
  return { lookup, explanation: explainLookup(lookup) };
}

export async function retrieveArtifact(library: ArtifactLibrary, id: string) {
  const lookup = await library.get(id);
  if (lookup.kind === 'missing') {
    throw new HostError('LIBRARY_MISSING', '产物标识从未出现。', { rpcCode: -32004 });
  }
  if (lookup.kind === 'cleaned') {
    throw new HostError('LIBRARY_CLEANED', '产物已清理，内容不可取回。', { rpcCode: -32005 });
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
  const lookup = await workspace.artifacts.get(id);
  if (lookup.kind === 'missing') {
    throw new HostError('LIBRARY_MISSING', '产物标识从未出现。', { rpcCode: -32004 });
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
      `这个平台（${platform}）没有已知的文件管理器调用方式。`,
    );
  }
  await revealPath(command);
  return { path: finalTarget, selected: isFile };
}
