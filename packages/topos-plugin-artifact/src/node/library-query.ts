import { existsSync } from 'node:fs';
import path from 'node:path';

import { ControlError, requiredString } from '@topos/core/plugin-control';
import type { PluginControlContext } from '@topos/plugin-node-api';

import { DEFAULT_OUTPUT_DIRNAME } from '../artifact/index.js';
import { isArtifactKind, type Artifact } from '../artifact/types.js';
import { createArtifactLibrary, type ArtifactLibrary } from '../library/library.js';
import { artifactLibraryDirOf } from '../library/paths.js';
import type { ArtifactEntry } from '../library/records.js';
import type { ArtifactQuery } from '../library/search.js';
import { explainLookup } from '../library/tombstone.js';
import { searchUserArtifacts, type UserArtifactEntry } from '../user-library.js';

export interface ArtifactRow {
  readonly delivered?: boolean;
  readonly canDeleteFile?: false;
  readonly id: string;
  readonly name: string;
  readonly kind: Artifact['kind'];
  readonly status: ArtifactEntry['status'];
  readonly bytes: number;
  readonly createdAt: number;
  readonly mediaType: string;
  readonly sessionId: string;
  readonly runId: string;
  readonly digest: string;
}

export interface LibraryPage<T> {
  readonly items: readonly T[];
  readonly total: number;
}

function optionalString(params: Record<string, unknown>, field: string): string | undefined {
  const value = params[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ControlError('INVALID_PARAMS', `${field} 必须是非空字符串。`, {
      rpcCode: -32602,
    });
  }
  return value;
}

function optionalCount(params: Record<string, unknown>, field: string): number | undefined {
  const value = params[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new ControlError('INVALID_PARAMS', `${field} 必须是正整数。`, { rpcCode: -32602 });
  }
  return value;
}

function requireRuntime(context: PluginControlContext) {
  if (context.runtime === undefined || context.userId === undefined) {
    throw new ControlError(
      'ARTIFACT_PLATFORM_UNAVAILABLE',
      '当前宿主未提供产物存储能力，无法访问资料库。',
    );
  }
  return { runtime: context.runtime, userId: context.userId };
}

export function workspaceIdOf(
  context: PluginControlContext,
  params: Record<string, unknown>,
): string {
  const workspaceId = optionalString(params, 'workspaceId') ?? context.workspaceId;
  if (workspaceId === undefined) {
    throw new ControlError(
      'NO_WORKSPACE',
      '尚未选择工作区，无法继续。请在左侧的「工作区」中选择一个，或点击该栏右侧的加号新建一个。',
    );
  }
  return workspaceId;
}

export function libraryForControl(
  context: PluginControlContext,
  workspaceId: string,
): ArtifactLibrary {
  const { runtime, userId } = requireRuntime(context);
  const paths = runtime.layout.workspace(userId, workspaceId);
  return createArtifactLibrary({
    workspaceId,
    index: runtime.storage.createEventStore(artifactLibraryDirOf(paths.dir)),
    blobs: runtime.blobs,
  });
}

export function deliveredPathOf(workspaceRoot: string, artifact: Artifact): string | undefined {
  if (artifact.origin.sourcePath !== undefined) {
    return path.isAbsolute(artifact.origin.sourcePath) ? artifact.origin.sourcePath : undefined;
  }
  if (!['output-dir', 'publish'].includes(artifact.origin.via) || artifact.name === '') {
    return undefined;
  }
  const outputRoot = path.join(workspaceRoot, DEFAULT_OUTPUT_DIRNAME);
  const target = path.resolve(outputRoot, artifact.name);
  return target.startsWith(`${outputRoot}${path.sep}`) ? target : undefined;
}

export function artifactRowOf(entry: ArtifactEntry, workspaceRoot?: string): ArtifactRow {
  const target =
    workspaceRoot === undefined ? undefined : deliveredPathOf(workspaceRoot, entry.artifact);
  const delivered = target === undefined ? undefined : existsSync(target);
  return {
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
    digest: entry.artifact.digest,
  };
}

export function artifactQueryOf(params: Record<string, unknown>): ArtifactQuery | undefined {
  const kind = optionalString(params, 'kind');
  if (kind !== undefined && !isArtifactKind(kind)) {
    throw new ControlError('INVALID_PARAMS', 'kind 不是合法产物类型。', { rpcCode: -32602 });
  }
  const sessionId = optionalString(params, 'sessionId');
  const limit = optionalCount(params, 'limit');
  return kind === undefined && sessionId === undefined && limit === undefined
    ? undefined
    : {
        ...(kind === undefined ? {} : { kind }),
        ...(sessionId === undefined ? {} : { sessionId }),
        ...(limit === undefined ? {} : { limit }),
      };
}

export function searchQueryOf(query: ArtifactQuery | undefined): ArtifactQuery | undefined {
  if (query?.limit === undefined) {
    return query;
  }
  const rest: ArtifactQuery = {
    ...(query.kind === undefined ? {} : { kind: query.kind }),
    ...(query.sessionId === undefined ? {} : { sessionId: query.sessionId }),
  };
  return Object.keys(rest).length === 0 ? undefined : rest;
}

export function libraryPageOf<T extends { readonly createdAt: number }>(
  rows: readonly T[],
  limit: number | undefined,
): LibraryPage<T> {
  if (limit === undefined) {
    return { items: rows, total: rows.length };
  }
  return {
    items: [...rows].sort((a, b) => b.createdAt - a.createdAt).slice(0, limit),
    total: rows.length,
  };
}

export async function searchLibrary(
  context: PluginControlContext,
  workspaceId: string,
): Promise<ArtifactRow[]> {
  const root = await requireWorkspace(context).rootOf(workspaceId);
  return (await libraryForControl(context, workspaceId).search()).map((entry) =>
    artifactRowOf(entry, root),
  );
}

export async function searchAllLibraries(
  context: PluginControlContext,
  query: ArtifactQuery | undefined,
): Promise<LibraryPage<ArtifactRow & { readonly workspaceId: string }>> {
  const { runtime, userId } = requireRuntime(context);
  const workspace = requireWorkspace(context);
  const entries = await searchUserArtifacts(runtime, userId, searchQueryOf(query));
  const roots = new Map<string, string | undefined>();
  for (const workspaceId of new Set(entries.map((entry) => entry.workspaceId))) {
    roots.set(workspaceId, await workspace.rootOf(workspaceId).catch(() => undefined));
  }
  const rows = entries.map((entry: UserArtifactEntry) => ({
    ...artifactRowOf(entry, roots.get(entry.workspaceId)),
    workspaceId: entry.workspaceId,
  }));
  return libraryPageOf(rows, query?.limit);
}

export function requireWorkspace(context: PluginControlContext) {
  if (context.workspace === undefined) {
    throw new ControlError(
      'ARTIFACT_PLATFORM_UNAVAILABLE',
      '当前宿主未提供工作区访问能力，无法访问资料库。',
    );
  }
  return context.workspace;
}

export async function explainArtifact(library: ArtifactLibrary, id: string) {
  const lookup = await library.get(id);
  return { lookup, explanation: explainLookup(lookup) };
}

export async function lookupAvailableArtifact(library: ArtifactLibrary, id: string) {
  const lookup = await library.get(id);
  if (lookup.kind === 'missing') {
    throw new ControlError(
      'LIBRARY_MISSING',
      '资料库中没有这件产物，它可能从未生成或已被删除。请在「资料库」中确认后重试。',
      { rpcCode: -32004 },
    );
  }
  if (lookup.kind === 'cleaned') {
    throw new ControlError(
      'LIBRARY_CLEANED',
      '这件产物的内容已被清理，无法取回；「资料库」中仅保留它的记录。请重新生成一次。',
      { rpcCode: -32005 },
    );
  }
  return lookup;
}

export async function retrieveArtifactBytes(
  context: PluginControlContext,
  library: ArtifactLibrary,
  id: string,
  usePreview = true,
): Promise<{
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly mediaType: string;
  readonly previewFailed?: boolean;
}> {
  const lookup = await lookupAvailableArtifact(library, id);
  const runtime = requireRuntime(context).runtime;
  let previewFailed = false;
  if (usePreview) {
    const preview = await runtime.preview?.preview(lookup.entry.artifact);
    previewFailed = preview?.degraded === 'provider-failed';
    const resource = preview?.preview?.resource;
    if (resource !== undefined) {
      try {
        return {
          name: lookup.entry.artifact.name,
          bytes: await runtime.blobs.get(resource.locator),
          mediaType: resource.mediaType,
        };
      } catch {
        // 可选派生缓存损坏时回退到原件。
        previewFailed = true;
      }
    }
  }
  return {
    name: lookup.entry.artifact.name,
    bytes: await library.fetch(id),
    mediaType: lookup.entry.artifact.mediaType,
    ...(previewFailed ? { previewFailed: true } : {}),
  };
}

export async function retrieveArtifactChunk(
  context: PluginControlContext,
  library: ArtifactLibrary,
  id: string,
  offset: number,
  length: number,
  usePreview = true,
): Promise<{
  readonly name: string;
  readonly mediaType: string;
  readonly bytes: Uint8Array;
  readonly nextOffset: number | null;
  readonly revision: string;
  readonly previewFailed?: boolean;
}> {
  const lookup = await lookupAvailableArtifact(library, id);
  const runtime = requireRuntime(context).runtime;
  const artifact = lookup.entry.artifact;
  const preview = usePreview ? await runtime.preview?.preview(artifact) : undefined;
  const resource = preview?.preview?.resource ?? {
    locator: artifact.locator,
    mediaType: artifact.mediaType,
  };
  const read = async (locator: string) => {
    const range = runtime.blobs.getRange;
    if (range === undefined) {
      const all = await runtime.blobs.get(locator);
      if (offset > all.byteLength) {
        throw new ControlError('INVALID_PARAMS', '预览分块读取位置超出文件。', { rpcCode: -32602 });
      }
      return { bytes: all.subarray(offset, offset + length), totalBytes: all.byteLength };
    }
    return range.call(runtime.blobs, locator, offset, length);
  };
  let contents: Awaited<ReturnType<typeof read>>;
  let mediaType = resource.mediaType;
  let locator = resource.locator;
  let previewFailed = usePreview && preview?.degraded === 'provider-failed';
  try {
    contents = await read(locator);
  } catch (cause) {
    if (resource.locator === artifact.locator) {
      throw cause;
    }
    locator = artifact.locator;
    contents = await read(locator);
    mediaType = artifact.mediaType;
    previewFailed = true;
  }
  const next = offset + contents.bytes.byteLength;
  return {
    name: artifact.name,
    mediaType,
    revision: locator,
    bytes: contents.bytes,
    nextOffset: next < contents.totalBytes ? next : null,
    ...(previewFailed ? { previewFailed: true } : {}),
  };
}

export async function retrieveArtifact(
  context: PluginControlContext,
  library: ArtifactLibrary,
  id: string,
  usePreview = true,
) {
  const payload = await retrieveArtifactBytes(context, library, id, usePreview);
  return { ...payload, bytes: Buffer.from(payload.bytes).toString('base64') };
}

export function requiredId(params: Record<string, unknown>): string {
  return requiredString(params, 'id');
}
