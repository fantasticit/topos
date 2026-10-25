/*
 * 这一份只用相对路径：验收包跨包直接复用它去打真实宿主（与 `plugin-catalog.ts` 同一条理由）。
 */
import type { FileExplanation } from '@topos/ui/shared/file-preview/model/file-explanation.js';
import type { RetrievedPayload } from '@topos/ui/shared/file-preview/model/file-preview.js';
import {
  retrievePayloadOf,
  thumbnailPayloadOf,
} from '@topos/ui/shared/file-preview/model/retrieve-payload.js';
import type { FileThumbnail } from '@topos/ui/platform/host/contracts/file-thumbnail.js';

/** 两个通用解码器住在 @topos/ui（插件界面同用），这里转出原名。 */
export { retrievePayloadOf, thumbnailPayloadOf };
import {
  filePageOf,
  sourceOfOwner,
  type FilePage,
  type FileRef,
  type FileSource,
} from '../model/file-sources.js';

/** 宿主桥里这一层只用得上的两样（结构类型，不引桥本身）。 */
interface SourceBridge {
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
  readonly previewOrigin?: string | undefined;
}

/**
 * **永远带着 owner 调用**：`plugin.call` 显式写 `pluginId`，不按方法名反查谁声明了它。
 * 一个文件只能经登记它的那个插件取内容——这是 U15 唯一的安全点。
 */
function callSource(
  bridge: SourceBridge,
  source: FileSource,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  return bridge.call('plugin.call', { pluginId: source.owner, method, params });
}

function refParams(ref: FileRef): Record<string, unknown> {
  return {
    id: ref.id,
    ...(ref.workspaceId === undefined || ref.workspaceId === ''
      ? {}
      : { workspaceId: ref.workspaceId }),
  };
}

export interface FileListQuery {
  readonly sessionId?: string | undefined;
  readonly workspaceId?: string | undefined;
  readonly query?: string | undefined;
  readonly limit: number;
}

/**
 * 问每一份来源要一页。**一份来源失败不连累别的**；全部失败才抛出去——「都没有文件」与
 * 「读不到」在界面上必须分得开（命令面板那句「无法读取」靠它）。
 */
export async function listFiles(
  bridge: SourceBridge,
  sources: readonly FileSource[],
  query: FileListQuery,
): Promise<FilePage> {
  const params = Object.fromEntries(
    Object.entries(query).filter(([, value]) => value !== undefined && value !== ''),
  );
  const pages = await Promise.allSettled(
    sources.map(async (source) =>
      filePageOf(await callSource(bridge, source, source.list, params), source, query.limit),
    ),
  );
  const answered = pages.flatMap((page) => (page.status === 'fulfilled' ? [page.value] : []));
  if (sources.length > 0 && answered.length === 0) {
    throw new Error('文件来源暂时无法读取。');
  }
  return {
    entries: answered.flatMap((page) => page.entries),
    omitted: answered.reduce((sum, page) => sum + page.omitted, 0),
  };
}

/** 取一份文件的内容。owner 没有登记来源（插件停用、或者根本不是它的）即答"取不到"。 */
export async function readFile(
  bridge: SourceBridge,
  sources: readonly FileSource[],
  ref: FileRef,
  original = false,
): Promise<RetrievedPayload | undefined> {
  const source = sourceOfOwner(sources, ref.owner);
  if (source === undefined || (original && source.originalDownload !== true)) {
    return undefined;
  }
  return retrievePayloadOf(
    await callSource(bridge, source, source.read, {
      ...refParams(ref),
      ...(original ? { original: true } : {}),
    }),
    bridge.previewOrigin,
  );
}

export async function thumbnailOfFile(
  bridge: SourceBridge,
  sources: readonly FileSource[],
  ref: FileRef,
): Promise<FileThumbnail> {
  const source = sourceOfOwner(sources, ref.owner);
  if (source?.thumbnail === undefined) {
    return { state: 'none' };
  }
  return thumbnailPayloadOf(await callSource(bridge, source, source.thumbnail, refParams(ref)));
}

const EXPLAIN_KINDS = ['available', 'removed', 'missing'] as const;

/** 「这份文件怎么了」。来源没登记说明方法、或答不出时不弹空壳浮层（答 `undefined`）。 */
export async function explainFile(
  bridge: SourceBridge,
  sources: readonly FileSource[],
  ref: FileRef,
): Promise<FileExplanation | undefined> {
  const source = sourceOfOwner(sources, ref.owner);
  if (source?.explain === undefined) {
    return undefined;
  }
  const raw = await callSource(bridge, source, source.explain, refParams(ref)).catch(
    () => undefined,
  );
  const body = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const kind = EXPLAIN_KINDS.find((one) => one === body.state);
  if (kind === undefined || typeof body.text !== 'string') {
    return undefined;
  }
  return {
    id: ref.id,
    kind,
    text: body.text,
    ...(typeof body.name === 'string' ? { name: body.name } : {}),
  };
}

/** 来源有没有登记「在文件管理器中定位」。没有就不摆那个按钮。 */
export function canRevealFile(sources: readonly FileSource[], owner: string): boolean {
  return sourceOfOwner(sources, owner)?.reveal !== undefined;
}

export async function revealFile(
  bridge: SourceBridge,
  sources: readonly FileSource[],
  ref: FileRef,
): Promise<void> {
  const source = sourceOfOwner(sources, ref.owner);
  if (source?.reveal === undefined) {
    throw new Error('该文件不支持在文件管理器中打开。');
  }
  await callSource(bridge, source, source.reveal, refParams(ref));
}
