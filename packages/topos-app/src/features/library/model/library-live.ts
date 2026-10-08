import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';
import type { ServerFrame } from '@topos/core/protocol';
import { fileFrameOf, type PublishedFileView } from '@/shared/lib/artifact-frames.js';

function libraryRowOfArtifact(
  artifact: PublishedFileView,
  sessionId: string,
  workspaceId: string | undefined,
): LibraryRow {
  return {
    id: artifact.id,
    name: artifact.name,
    kind: artifact.kind,
    status: 'available',
    bytes: artifact.bytes,
    createdAt: artifact.createdAt,
    mediaType: artifact.mediaType,
    sessionId,
    /*
     * **认不出工作区时不写这个键**，而不是写一个空串：下游按"有没有它"分组
     * （`buildLibraryHierarchy`），空串会开出一个名字也是空的分组，
     * 比明确的「未关联工作区」更难解释。
     */
    ...(workspaceId === undefined || workspaceId === '' ? {} : { workspaceId }),
    runId: artifact.origin.runId,
    digest: artifact.digest,
  };
}

/**
 * 从实时帧中取出新发布的资料库条目。
 *
 * **工作区要一起带上。** 不带的后果实测过：一次任务刚产出的文件全部落在
 * 「未关联工作区」下面（任务名解析得出来，工作区解析不出来），要等下一次全量
 * `library.search-all` 才归位——用户看到的是"刚做完的东西不在自己的工作区里"。
 */
export function publishedLibraryRowOf(
  frame: ServerFrame,
  sessionId: string,
  workspaceId?: string | undefined,
): LibraryRow | undefined {
  if (frame.kind !== 'event') {
    return undefined;
  }
  const published = fileFrameOf(frame.event);
  return published?.kind === 'published' && typeof published.file.id === 'string'
    ? libraryRowOfArtifact(published.file as unknown as PublishedFileView, sessionId, workspaceId)
    : undefined;
}

/** 实时事件只补新条目；资料库 RPC 给出的清理状态、交付状态仍是当前事实。 */
export function withPublishedArtifact(
  library: readonly LibraryRow[],
  published: LibraryRow | undefined,
): readonly LibraryRow[] {
  if (published === undefined || library.some((item) => item.id === published.id)) {
    return library;
  }
  return [...library, published];
}
