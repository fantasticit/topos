import { useCallback, useMemo, useRef } from 'react';

import {
  activeCatalogSurfaces,
  type PluginCatalogRow,
} from '@/features/capabilities/data/index.js';
import type { ThumbnailSource } from '@/features/conversation/index.js';
import type { GuiRow, TranscriptState } from '@/features/conversation/model/index.js';
import type { LiveState } from '@/app/composition/live-state.js';
import { useSessionFiles } from '@/app/composition/use-session-files.js';
import type { FileExplanation, RetrievedPayload } from '@/features/file-preview/index.js';
import {
  canRevealFile,
  explainFile,
  fileOwnerIndexOf,
  fileSourcesOf,
  readFile,
  revealFile,
  sourceOfOwner,
  thumbnailOfFile,
  type FileEntry,
  type FileRef,
  type FileSource,
} from '@/features/file-sources/index.js';
import type { FileThumbnail } from '@/platform/host/contracts/file-thumbnail.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

/**
 * **对话里打开一份文件的那几个口子**，一律按 owner 路由（硬切 C3c 收口 C3b 的「按裸 id」）。
 *
 * 转录的文件行、`@` 提及与检视分区交上来的是 owner 给的不透明标识；这里把它翻成带 owner 的
 * 引用——owner 只取自**本会话里亲眼见过的**那几处：实时文件行（owner 由平台从事件类型解析）
 * 与文件来源列举回来的条目。两个 owner 撞上同一个标识、或者谁都没见过它，就答不出，答不出
 * 就不取：宁可点不开，也不拿一个裸标识去挨个问来源。
 *
 * 取原件与取缩略图两个口子**身份只随 bridge、来源与注入的取件口变**（缩略图取件口每帧换
 * 身份会让每一格图片每帧退回骨架，`thumbnail-refetch` 那条用例守着）；会随每一帧变的
 * 「谁是 owner」放在 ref 里读。
 */
export interface ConversationFilePorts {
  readonly sources: readonly FileSource[];
  readonly refOf: (id: string, workspaceId?: string) => FileRef | undefined;
  readonly entryOf: (id: string) => FileEntry | undefined;
  readonly retrieve: (id: string) => Promise<RetrievedPayload | undefined>;
  readonly thumbnail: ThumbnailSource;
  readonly read: (ref: FileRef) => Promise<RetrievedPayload | undefined>;
  readonly readOriginal: (ref: FileRef) => Promise<RetrievedPayload | undefined>;
  readonly canDownloadOriginal: (owner: string) => boolean;
  readonly explain: (ref: FileRef) => Promise<FileExplanation | undefined>;
  readonly canReveal: (owner: string) => boolean;
  readonly reveal: (ref: FileRef) => Promise<void>;
}

function knownFilesOf(rows: readonly GuiRow[], files: readonly FileEntry[]) {
  const live = rows.flatMap((row) =>
    row.kind === 'file' && row.pluginOwner !== undefined && row.fileId !== undefined
      ? [{ owner: row.pluginOwner, id: row.fileId }]
      : [],
  );
  return [...live, ...files];
}

function useKnownFileRefs(rows: readonly GuiRow[], files: readonly FileEntry[]) {
  const owners = useMemo(() => fileOwnerIndexOf(knownFilesOf(rows, files)), [rows, files]);
  const known = useRef({ owners, files });
  known.current = { owners, files };
  const entryOf = useCallback((id: string) => {
    const owner = known.current.owners.get(id);
    return owner == null
      ? undefined
      : known.current.files.find((file) => file.owner === owner && file.id === id);
  }, []);
  const refOf = useCallback(
    (id: string, workspaceId?: string): FileRef | undefined => {
      const owner = known.current.owners.get(id);
      if (owner == null) {
        return undefined;
      }
      const origin = workspaceId ?? entryOf(id)?.workspaceId;
      return { owner, id, ...(origin === undefined ? {} : { workspaceId: origin }) };
    },
    [entryOf],
  );
  return { entryOf, refOf };
}

function useConversationThumbnail(
  bridge: HostBridge | undefined,
  sources: readonly FileSource[],
  refOf: ConversationFilePorts['refOf'],
  entryOf: ConversationFilePorts['entryOf'],
  sessionId: string | null | undefined,
): ThumbnailSource {
  const sessionScope = useRef(sessionId);
  sessionScope.current = sessionId;
  return useMemo(
    () =>
      Object.assign(
        async (id: string): Promise<FileThumbnail> => {
          const ref = refOf(id);
          return bridge === undefined || ref === undefined
            ? { state: 'none' }
            : thumbnailOfFile(bridge, sources, ref);
        },
        {
          keyOf: (id: string) => {
            const ref = refOf(id);
            return ref === undefined
              ? undefined
              : JSON.stringify([
                  sessionScope.current,
                  ref.owner,
                  ref.workspaceId,
                  ref.id,
                  entryOf(id)?.updatedAt,
                ]);
          },
        },
      ),
    [bridge, sources, refOf, entryOf],
  );
}

export function useConversationFiles(input: {
  readonly bridge: HostBridge | undefined;
  readonly catalog: readonly PluginCatalogRow[];
  readonly files: readonly FileEntry[];
  readonly rows: readonly GuiRow[];
  readonly sessionId?: string | null | undefined;
  /** 无宿主的用例与预览注入的取件口：给了就按标识直接取。 */
  readonly injected?: ((id: string) => Promise<RetrievedPayload | undefined>) | undefined;
}): ConversationFilePorts {
  const { bridge, injected } = input;
  const sources = useMemo(() => fileSourcesOf(input.catalog), [input.catalog]);
  const { entryOf, refOf } = useKnownFileRefs(input.rows, input.files);
  const read = useCallback(
    async (ref: FileRef) => {
      if (injected !== undefined) {
        return injected(ref.id);
      }
      return bridge === undefined ? undefined : readFile(bridge, sources, ref);
    },
    [bridge, injected, sources],
  );
  const readOriginal = useCallback(
    async (ref: FileRef) => {
      if (injected !== undefined) {
        return injected(ref.id);
      }
      return bridge === undefined ? undefined : readFile(bridge, sources, ref, true);
    },
    [bridge, injected, sources],
  );
  const canDownloadOriginal = useCallback(
    (owner: string) => sourceOfOwner(sources, owner)?.originalDownload === true,
    [sources],
  );
  const retrieve = useCallback(
    async (id: string) => {
      if (injected !== undefined) {
        return injected(id);
      }
      const ref = refOf(id);
      return ref === undefined ? undefined : read(ref);
    },
    [injected, read, refOf],
  );
  const thumbnail = useConversationThumbnail(bridge, sources, refOf, entryOf, input.sessionId);
  const explain = useCallback(
    async (ref: FileRef) => (bridge === undefined ? undefined : explainFile(bridge, sources, ref)),
    [bridge, sources],
  );
  const canReveal = useCallback(
    (owner: string) => bridge !== undefined && canRevealFile(sources, owner),
    [bridge, sources],
  );
  const reveal = useCallback(
    async (ref: FileRef) => {
      if (bridge !== undefined) {
        await revealFile(bridge, sources, ref);
      }
    },
    [bridge, sources],
  );
  return useMemo(
    () => ({
      sources,
      refOf,
      entryOf,
      retrieve,
      thumbnail,
      read,
      readOriginal,
      canDownloadOriginal,
      explain,
      canReveal,
      reveal,
    }),
    [
      sources,
      refOf,
      entryOf,
      retrieve,
      thumbnail,
      read,
      readOriginal,
      canDownloadOriginal,
      explain,
      canReveal,
      reveal,
    ],
  );
}

export interface ConversationFileState {
  readonly files: readonly FileEntry[];
  readonly filesOmitted: number;
  readonly actions: ConversationFilePorts;
  /** 对话页那一格要的几样，一次摊开（组合根贴着行数上限）。 */
  readonly conversationProps: ReturnType<typeof conversationFilePropsOf>;
  /**
   * 「在……中查看」：打开文件来源所属插件声明的那个 route 槽界面（design §23.19）。没有来源
   * 声明界面、或那个界面此刻不在目录里，就一个属性都不给——入口整个不摆。
   */
  readonly openSurfaceProps: (
    dispatch: (action: { readonly type: 'route'; readonly route: string }) => void,
  ) => { readonly onOpenLibrary?: () => void };
}

/**
 * 文件来源声明的「查看」界面落到哪条路由。**只认目录里该插件自己声明、此刻在运行的 route 槽**：
 * 来源写了一个不存在或不属于它的界面，平台不去打开任何东西。
 */
export function fileSourceRouteOf(catalog: readonly PluginCatalogRow[]): string | undefined {
  return fileSourceSurfaceOf(catalog)?.id;
}

/**
 * 文件列表那一页在清单里声明的标题（平台文案指路时用）。取法与 `fileSourceRouteOf` 同源：
 * 页面不在目录里就是 `undefined`，调用方整句降级为不含指引的句子。
 */
export function fileSourcePageTitleOf(catalog: readonly PluginCatalogRow[]): string | undefined {
  return fileSourceSurfaceOf(catalog)?.title;
}

function fileSourceSurfaceOf(catalog: readonly PluginCatalogRow[]) {
  const routes = activeCatalogSurfaces(catalog, 'route');
  for (const source of fileSourcesOf(catalog)) {
    const route = routes.find(
      (surface) => surface.pluginId === source.owner && surface.id === source.surface,
    );
    if (route !== undefined) {
      return route;
    }
  }
  return undefined;
}

const NO_ROWS: readonly GuiRow[] = [];

/**
 * 组合根那一侧的整套：按会话拉文件来源（`use-session-files.ts`）、断线时回落到注入的那份、
 * 再配上按 owner 路由的打开口子。没连上宿主时以预览 / 用例注入的 `files` 为准。
 */
export function useConversationFileState(
  bridge: HostBridge | undefined,
  live: Pick<LiveState, 'connected' | 'files' | 'filesOmitted' | 'pluginCatalog'>,
  offline: {
    readonly files?: readonly FileEntry[] | undefined;
    readonly onRetrieve?: ((id: string) => Promise<RetrievedPayload | undefined>) | undefined;
  },
  transcript: TranscriptState | undefined,
  session: {
    readonly sessionId: string | null;
    readonly dispatchLive: Parameters<typeof useSessionFiles>[3];
  },
): ConversationFileState {
  useSessionFiles(bridge, live.pluginCatalog, session.sessionId, session.dispatchLive);
  const files = live.connected ? live.files : (offline.files ?? []);
  const actions = useConversationFiles({
    bridge,
    catalog: live.pluginCatalog,
    files,
    rows: transcript?.rows ?? NO_ROWS,
    sessionId: session.sessionId,
    injected: offline.onRetrieve,
  });
  const filesOmitted = live.connected ? live.filesOmitted : 0;
  const conversationProps = conversationFilePropsOf({ files, filesOmitted, actions });
  const route = useMemo(() => fileSourceRouteOf(live.pluginCatalog), [live.pluginCatalog]);
  const openSurfaceProps = (
    dispatch: (action: { readonly type: 'route'; readonly route: string }) => void,
  ) => (route === undefined ? {} : { onOpenLibrary: () => dispatch({ type: 'route', route }) });
  return { files, filesOmitted, actions, conversationProps, openSurfaceProps };
}

function conversationFilePropsOf(
  state: Pick<ConversationFileState, 'files' | 'filesOmitted' | 'actions'>,
) {
  return {
    files: state.files,
    filesOmitted: state.filesOmitted,
    fileActions: state.actions,
    onRetrieve: state.actions.retrieve,
    onThumbnail: state.actions.thumbnail,
  };
}
