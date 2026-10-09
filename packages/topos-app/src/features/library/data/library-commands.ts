import { retrievePayloadOf, thumbnailPayloadOf } from '@/features/file-sources/data/index.js';
import type { RetrievedPayload } from '@topos/ui/shared/file-preview/model/index.js';
import {
  asLibrary,
  asLibraryPage,
  type LibraryPage,
} from '@/features/library/data/library-parse.js';
import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { callPluginControl } from '@/platform/host/plugin-control.js';

/**
 * 这个用户**所有**工作空间里的产物。
 *
 * 与命令行的 `topos library --all` 是同一个能力（宿主上同一个 `library.search-all`）：
 * 用户问的是"我做过的那份东西在哪"，而他多半忘了那是在哪个空间里做的。
 *
 * 宿主不认这个方法时给空表：老版本的 sidecar 不该让整页崩掉，代价至多是总览为空。
 */
export async function loadAllArtifacts(
  bridge: HostBridge,
  query?: ArtifactPageQuery,
): Promise<LibraryPage> {
  const params = searchAllParamsOf(query);
  const raw = await (
    params === undefined
      ? callPluginControl(bridge, 'library.search-all')
      : callPluginControl(bridge, 'library.search-all', params)
  ).catch(() => []);
  return asLibraryPage(raw);
}

export interface ArtifactPageQuery {
  readonly kind?: string;
  readonly sessionId?: string;
  /** 最多要多少行。**不给即不设上限**——那是老行为，而它正是白屏的来路。 */
  readonly limit?: number;
}

/**
 * **转录与输入区那一问要多少件。**
 *
 * 一轮最多画 10 行产物（`TURN_FILE_LIMIT`），超出的由折叠行代表；转录窗口本身
 * 也只有 400 行。也就是说这一问真正用得上的是几十件，200 已经宽出一个量级。
 *
 * 上界是拿实测反推的：那条会话的 61,094 行是 38.5 MB，约 660 字节一行——200 行是
 * 130 KB 上下，与它差两个半量级。再大的数字买不到任何屏幕上看得见的东西。
 */
export const SESSION_LIBRARY_LIMIT = 200;

/**
 * **「我的文件」那一页要多少件。**
 *
 * 比会话那一档大一个量级，因为这一页的**搜索是在已经拉回来的那份上做的**：
 * 上限收得太紧，用户在搜索框里打字就搜不到自己两周前那份东西了。
 *
 * 2000 是按这一页自己的性能闸反推的：它一页画 50 行（`LIBRARY_PAGE_SIZE`，实测
 * 3000 行渲染 1500 毫秒），2000 行是 40 页——翻得到头，而载荷约 1.3 MB，与那份
 * 38.5 MB 差一个半量级。**它不是"用户总共能有多少文件"**，超出的部分由页顶那句
 * 交代指路，不是悄悄没了。
 */
export const LIBRARY_PAGE_LIMIT = 2000;

/**
 * 查询条件 → 线上参数。**一格都没有就一个参数都不带**（那是"全部"）。
 *
 * `sessionId` 这一格是"只要这条会话产出的那几件"：开场那次全量拉取实测答出 32532 行、
 * 13.4 MB，而转录与输入区要的只是其中几条（理由与时序写在 `use-session-library.ts`）。
 * 空串当没给——宿主的 `optionalString` 会把空串当成非法参数拒掉。
 */
function searchAllParamsOf(
  query: ArtifactPageQuery | undefined,
): Record<string, unknown> | undefined {
  const kind = query?.kind === undefined || query.kind === '' ? undefined : query.kind;
  const sessionId =
    query?.sessionId === undefined || query.sessionId === '' ? undefined : query.sessionId;
  const limit = query?.limit;
  if (kind === undefined && sessionId === undefined && limit === undefined) {
    return undefined;
  }
  return {
    ...(kind === undefined ? {} : { kind }),
    ...(sessionId === undefined ? {} : { sessionId }),
    ...(limit === undefined ? {} : { limit }),
  };
}

/**
 * **一个工作区里的产物**（`library.search`）。
 *
 * 与 `loadAllArtifacts` 的分工是量级：那一条问的是"这个用户做过什么"，开场那次全量
 * 实测 32532 行、13.4 MB（`use-session-library.ts` 记着这笔账），因此它只在用户明确
 * 要求跨工作区时才走；这一条只问当前这个工作区，是命令面板"按文件名找东西"的底料。
 *
 * **失败不吞成空表**：宿主报错、超时、老版本 sidecar 不认这条方法——三种情况若都答
 * 空表，屏幕上就是「我的文件 0」，而那**同时也是"这个工作区确实没有文件"的样子**。
 * 用户与下一个评审者都没有办法分辨（这个恒 0 已经骗过两轮评审了）。抛出去，由调用方
 * 决定怎么说。
 */
export async function loadWorkspaceArtifacts(
  bridge: HostBridge,
  workspaceId: string,
): Promise<LibraryRow[]> {
  return asLibrary(await callPluginControl(bridge, 'library.search', { workspaceId }));
}

/**
 * 在系统文件管理器里打开这件产物所在的位置。
 *
 * **只传标识**：路径由宿主自己算（产物是内容快照，界面无从知道它来自哪个文件），
 * 而"揭示任意路径"这个能力也不该交给渲染层。
 */
export async function revealArtifact(
  bridge: HostBridge,
  id: string,
  workspaceId: string,
): Promise<void> {
  await callPluginControl(bridge, 'library.reveal', { id, workspaceId });
}

export async function deleteArtifactFile(
  bridge: HostBridge,
  id: string,
  workspaceId: string,
): Promise<void> {
  await callPluginControl(bridge, 'library.delete', { id, workspaceId, confirmed: true });
}

/**
 * 取回一件产物的内容。
 *
 * 调用方注入的那份优先（用例注入的就是它）；没有 bridge 时给 `undefined` 而不是
 * 抛错——那只表示"这会儿取不了"，不是一次故障。
 */
/** 「我的文件」页沿用的旧名，解码器已迁为通用文件来源那一份。 */
export { retrievePayloadOf, thumbnailPayloadOf };

export async function retrieveArtifact(
  bridge: HostBridge | undefined,
  id: string,
  injected: ((id: string) => Promise<RetrievedPayload | undefined>) | undefined,
  /**
   * 这件产物在哪个工作区。**不给就落到当前选中的那个**——宿主在分派任何库方法之前
   * 就按它取工作区，所以命令面板搜到别处的文件时必须带上，
   * 否则拿当前工作区去查那个 id，只会答"查不到"。
   */
  workspaceId?: string | undefined,
): Promise<RetrievedPayload | undefined> {
  if (injected !== undefined) {
    return injected(id);
  }
  if (bridge === undefined) {
    return undefined;
  }
  const params = workspaceId === undefined ? { id } : { id, workspaceId };
  return retrievePayloadOf(
    await callPluginControl(bridge, 'library.retrieve', params),
    bridge.previewOrigin,
  );
}
