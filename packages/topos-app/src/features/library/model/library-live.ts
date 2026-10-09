import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';
import type { ServerFrame } from '@topos/core/protocol';
import { pluginEventType } from '@topos/plugin-contract';

/**
 * 资料库插件发布帧的**过渡读法**（硬切 C3a 起；C3b 起转录改读通用文件块，只剩这一处）。
 * 资料库页的实时补行要的是 owner 自己那格 `artifact`（类别、摘要、创建时刻），通用文件块
 * 里没有；C3c 资料库页迁入 owner 界面后随之删除。
 */
const PUBLISHED_FRAME_TYPE = pluginEventType('@topos/plugin-artifact', 'published');

/** 发布帧里那份文件视图。字段一律防御性读取：线上来的东西不可信。 */
interface PublishedFileView {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly mediaType: string;
  readonly bytes: number;
  readonly digest: string;
  readonly createdAt: number;
  readonly origin: { readonly runId: string };
}

function publishedViewOf(event: {
  readonly type: string;
  readonly unknownType?: unknown;
  readonly payload?: unknown;
}): PublishedFileView | undefined {
  if (event.type !== '$unknown' || event.unknownType !== PUBLISHED_FRAME_TYPE) {
    return undefined;
  }
  const payload = event.payload as { readonly artifact?: unknown } | null | undefined;
  const view = payload?.artifact as { readonly id?: unknown } | null | undefined;
  return typeof view === 'object' && view !== null && typeof view.id === 'string'
    ? (view as PublishedFileView)
    : undefined;
}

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
  const published = publishedViewOf(frame.event);
  return published === undefined
    ? undefined
    : libraryRowOfArtifact(published, sessionId, workspaceId);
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
