import type { ServerFrame } from '@topos/core/protocol';
import { parsePluginEventType } from '@topos/plugin-contract';

import { PRESENTATION_FIELD, presentationOf } from '@/shared/lib/presentation.js';
import { fileKeyOf, type FileEntry } from '@/features/file-sources/model/file-sources.js';

/**
 * **实时帧里的文件块进本会话文件表**（硬切 C3c，取代资料库页对 owner 发布帧的过渡读法）。
 *
 * 只认命名空间帧（`plugin.<pluginKey>.<local>`），owner 取平台从事件类型解析出来的那一个，
 * 载荷自报的不算——插件 A 不能把文件挂到插件 B 名下。已取代的那一份不进表（它不再上屏，
 * 也不该再被 `@` 候选与检视分区当成「本会话产出」）。
 */
export function liveFilesOf(
  frame: ServerFrame,
  sessionId: string,
  workspaceId: string | undefined,
  now: number,
): readonly FileEntry[] {
  if (frame.kind !== 'event') {
    return [];
  }
  const event = frame.event as {
    readonly type: string;
    readonly unknownType?: unknown;
    readonly payload?: unknown;
  };
  const type = event.type === '$unknown' ? event.unknownType : event.type;
  const owner = typeof type === 'string' ? parsePluginEventType(type) : undefined;
  const payload = event.payload as Readonly<Record<string, unknown>> | null | undefined;
  if (owner === undefined || typeof payload !== 'object' || payload === null) {
    return [];
  }
  const files = presentationOf(payload[PRESENTATION_FIELD])?.files ?? [];
  const frameRunId = (frame as { readonly runId?: unknown }).runId;
  const runId = typeof frameRunId === 'string' ? frameRunId : undefined;
  return files
    .filter((file) => file.status !== 'superseded')
    .map((file) => ({
      owner: owner.pluginId,
      id: file.id,
      name: file.name,
      sessionId,
      updatedAt: now,
      ...(file.bytes === undefined ? {} : { bytes: file.bytes }),
      ...(file.mediaType === undefined ? {} : { mediaType: file.mediaType }),
      ...(runId === undefined ? {} : { runId }),
      ...(workspaceId === undefined || workspaceId === '' ? {} : { workspaceId }),
    }));
}

/** 已有的不覆盖（宿主列举的那一份更全），没见过的接在后面。 */
export function withLiveFiles(
  files: readonly FileEntry[],
  arrived: readonly FileEntry[],
): readonly FileEntry[] {
  if (arrived.length === 0) {
    return files;
  }
  const known = new Set(files.map(fileKeyOf));
  const fresh = arrived.filter((file) => !known.has(fileKeyOf(file)));
  return fresh.length === 0 ? files : [...files, ...fresh];
}

/**
 * 一个不透明标识在本会话里属于哪个 owner。**两个 owner 撞上同一个标识即答不出**（`null`）：
 * 组合根拿它把转录与 `@` 提及里的裸标识翻成带 owner 的引用，答不出就不取——宁可点不开，
 * 也不猜一个 owner 去取别家的内容。
 */
export function fileOwnerIndexOf(
  known: readonly { readonly owner: string; readonly id: string }[],
): ReadonlyMap<string, string | null> {
  const index = new Map<string, string | null>();
  for (const one of known) {
    const seen = index.get(one.id);
    index.set(one.id, seen === undefined || seen === one.owner ? one.owner : null);
  }
  return index;
}
