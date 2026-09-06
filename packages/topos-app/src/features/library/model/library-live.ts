import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';
import type { ArtifactView, ServerFrame } from '@topos/core/protocol';

function libraryRowOfArtifact(artifact: ArtifactView, sessionId: string): LibraryRow {
  return {
    id: artifact.id,
    name: artifact.name,
    kind: artifact.kind,
    status: 'available',
    bytes: artifact.bytes,
    createdAt: artifact.createdAt,
    mediaType: artifact.mediaType,
    sessionId,
    runId: artifact.origin.runId,
    digest: artifact.digest,
  };
}

/** 从实时帧中取出新发布的资料库条目。 */
export function publishedLibraryRowOf(
  frame: ServerFrame,
  sessionId: string,
): LibraryRow | undefined {
  if (frame.kind !== 'event' || frame.event.type !== 'artifact.published') {
    return undefined;
  }
  return libraryRowOfArtifact(frame.event.artifact, sessionId);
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
