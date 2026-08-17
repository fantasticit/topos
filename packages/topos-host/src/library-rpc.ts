import {
  explainLookup,
  isArtifactKind,
  type ArtifactEntry,
  type ArtifactLibrary,
  type ArtifactQuery,
  type UserArtifactEntry,
} from '@topos/core';

import { HostError } from './errors.js';
import { optionalString } from './json-rpc.js';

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
