import { useEffect, useMemo, useState } from 'react';

import type { AppAction, AppState } from '@/app/composition/app-state.js';
import type { HostActions } from '@/app/composition/host-actions.js';
import { adjacentSessionId } from '@/app/routing/use-app-shortcuts.js';
import {
  CommandPalette,
  type PaletteAction,
  type PaletteFile,
  type PaletteRouteEntry,
  type SearchTaskContent,
} from '@/features/command-palette/index.js';
import type { UiSession } from '@/features/conversation/model/index.js';
import { asSessions } from '@/features/conversation/data/index.js';
import {
  fileKeyOf,
  listFiles,
  type FileEntry,
  type FileSource,
} from '@/features/file-sources/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { appMessage } from '@/shared/ui/app-statics.js';
import type { ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import { toggleFullscreen } from '@/platform/desktop/native-shortcuts.js';

/**
 * 命令面板在这个应用里的**装配**。
 *
 * 面板自己不认识宿主、不认识 reducer——它只交出一个 `PaletteAction`。这一层把那个值
 * 翻译成既有的 dispatch 或宿主调用，**一条新能力都不造**（design.md D6）。
 */
export function WorkspacePalette(props: {
  readonly state: AppState;
  readonly dispatch: (action: AppAction) => void;
  readonly sessions: readonly UiSession[];
  readonly workspaces: readonly ListedWorkspace[];
  /** 当前任务产出的文件（通用文件来源）。 */
  readonly files: readonly FileEntry[];
  /** 目录里登记的文件来源。一份都没有时面板不出现文件那一组（U15）。 */
  readonly fileSources: readonly FileSource[];
  /**
   * 没有它，"扩大到全部工作区"那一行**仍然摆在那儿**（它由 `paletteExtras` 无条件产出），
   * 只是按下去不会有新数据进来；当前工作区的文件也拉不到，文件那一格只剩当前
   * 任务产出的那几件。面板其余部分照常工作。
   */
  readonly bridge?: HostBridge | undefined;
  readonly actions?: HostActions | undefined;
  readonly busy: boolean;
  readonly onSelectWorkspace: (workspaceId: string) => void;
  /** 打开一份文件的预览。**收整条**，不收 id——owner、出处与名字都跟着走。 */
  readonly onOpenFile: (entry: FileEntry) => void;
  /** 在文件管理器里定位一份文件（来源登记了定位方法才有效）。 */
  readonly onRevealFile?: ((entry: FileEntry) => Promise<void>) | undefined;
  /** 插件声明进侧栏一级的界面（与侧栏同一份、同一顺序）。 */
  readonly primaryRoutes?: readonly PaletteRouteEntry[] | undefined;
  /** 平台「插件」入口在 order 数轴上的位置（与插件声明的 order 同轴）。 */
  readonly pluginsOrder?: number | undefined;
  readonly onNew: () => void;
  readonly onStop: () => void;
  readonly onToggleSidebar: () => void;
  readonly onToggleArtifacts: () => void;
}) {
  const { state, dispatch, bridge } = props;
  const sources = props.fileSources;
  const filesTitle = paletteFilesTitleOf(sources);
  /*
   * 扩大到全部工作区之后多出来的那些行。**单独存一格**，不混进 live 状态：
   * 它是一次性的搜索结果，不是这个工作区的真实列表；混进去会让侧边栏也跟着长出
   * 别的工作区的任务。
   */
  const [wider, setWider] = useState<{
    readonly sessions: readonly UiSession[];
    readonly files: readonly FileEntry[];
  }>({ sessions: [], files: [] });
  /**
   * 当前工作区里的产物。
   *
   * **不能只吃当前会话那份文件清单**：那一份是"当前这条任务产出的那几件"
   * （`use-session-library.ts` 按 `sessionId` 拉的），而面板明说它在按文件名搜这个
   * 工作区——用两份不同量级的数据说同一句话，用户搜上周那个文件会被告知"未找到"。
   *
   * 在面板打开的那一刻问一次，不在启动时：那次全量是 main 刚刚为性能拿掉的东西。
   */
  const [workspaceFiles, setWorkspaceFiles] = useState<readonly FileEntry[]>([]);
  /** 这个工作区的文件读不到了。**与"确实没有文件"必须分得开**（见 `loadWorkspaceArtifacts`）。 */
  const [filesUnavailable, setFilesUnavailable] = useState(false);
  const open = state.overlay === 'palette';

  useEffect(() => {
    if (!open) {
      // 关掉就把两份快照都放掉：它们是一次搜索的结果，留着会让下一次打开看见旧行
      //（切了工作区之后甚至会冒出已归档任务的幽灵行）。
      setWider({ sessions: [], files: [] });
      setWorkspaceFiles([]);
      setFilesUnavailable(false);
      return undefined;
    }
    if (bridge === undefined || state.workspaceId === '' || sources.length === 0) {
      setWorkspaceFiles([]);
      return undefined;
    }
    let dropped = false;
    const workspaceId = state.workspaceId;
    void listFiles(bridge, sources, { workspaceId, limit: PALETTE_FILE_LIMIT })
      .then((page) => {
        // 应答回来时面板可能已经关了，或者人已经切走了工作区。
        if (dropped) {
          return;
        }
        // 来源只答这个工作区的条目；没写出处的盖上它，面板按范围比对这一格。
        setWorkspaceFiles(stampWorkspace(page.entries, workspaceId));
        setFilesUnavailable(false);
      })
      .catch(() => {
        if (!dropped) {
          setFilesUnavailable(true);
        }
      });
    return () => {
      dropped = true;
    };
  }, [open, bridge, state.workspaceId, sources]);

  /*
   * 两份合并按来源记住：面板随根组件每帧重渲，而文件表可能上万行——每帧合并一遍、再各
   * 映射一遍，面板里那层记忆也跟着每帧失效。
   */
  const sessions = useMemo(
    () => mergeById(props.sessions, wider.sessions, (one) => one.sessionId),
    [props.sessions, wider.sessions],
  );
  const rows = useMemo(
    () => mergeById(mergeById(props.files, workspaceFiles, fileKeyOf), wider.files, fileKeyOf),
    [props.files, workspaceFiles, wider.files],
  );
  const files: readonly PaletteFile[] = useMemo(
    () =>
      rows.map((row) => ({
        id: row.id,
        name: row.name,
        at: row.updatedAt,
        ...(row.workspaceId === undefined ? {} : { workspaceId: row.workspaceId }),
      })),
    [rows],
  );
  // 稳定引用：面板按它决定要不要重新搜正文，每帧换一个函数会让防抖永远等不到头。
  const searchContent = useMemo(
    () => (bridge === undefined ? undefined : taskContentSearch(bridge)),
    [bridge],
  );

  const run = (action: PaletteAction) => {
    if (action.type === 'noop') {
      return;
    }
    if (action.type === 'new-task' || action.type === 'new-task-with') {
      props.onNew();
      dispatch({ type: 'route', route: 'launchpad' });
      if (action.type === 'new-task-with') {
        // 走的是「召唤一位专家」那条既有的路：输入框自己消费掉之后回报空串。
        dispatch({ type: 'compose-prompt', text: action.text });
      }
      return;
    }
    if (action.type === 'open-session') {
      dispatch({ type: 'select-session', sessionId: action.sessionId });
      return;
    }
    if (action.type === 'select-workspace') {
      props.onSelectWorkspace(action.workspaceId);
      return;
    }
    if (action.type === 'open-file') {
      const row = rows.find((one) => one.id === action.fileId);
      // 同一标识只取第一份：面板里每一行都带着 owner，不会拿裸标识去问别家来源。
      if (row === undefined) {
        return;
      }
      /*
       * **预览只画在转录那一屏**（`visibleTranscriptPreview` 的路由门）。冷启动与刚切完
       * 工作区时缺省停在起始页——不切过去的话，面板收起、屏幕上一个字都不出现。
       */
      dispatch({ type: 'route', route: 'transcript' });
      props.onOpenFile(row);
      return;
    }
    if (action.type === 'reveal-file') {
      // 别处的文件要把出处一起交出去，否则来源拿当前工作区去查这个 id。
      const row = rows.find(
        (one) => one.id === action.fileId && one.workspaceId === action.workspaceId,
      );
      if (row !== undefined) {
        void props.onRevealFile?.(row);
      }
      return;
    }
    if (action.type === 'reveal-workspace') {
      void props.actions?.revealWorkspace(action.workspaceId);
      return;
    }
    if (action.type === 'archive-session') {
      void props.actions?.archiveSession(action.sessionId);
      return;
    }
    runInterface(action);
  };

  const runInterface = (action: PaletteAction) => {
    if (action.type === 'route') {
      dispatch({ type: 'route', route: action.route });
      return;
    }
    if (action.type === 'open-settings') {
      dispatch({ type: 'open-settings' });
      return;
    }
    if (action.type === 'toggle-sidebar') {
      props.onToggleSidebar();
      return;
    }
    if (action.type === 'toggle-artifacts') {
      props.onToggleArtifacts();
      return;
    }
    if (action.type === 'toggle-scheme') {
      dispatch({ type: 'scheme', scheme: state.scheme === 'dark' ? 'light' : 'dark' });
      return;
    }
    if (action.type === 'focus-composer') {
      document.querySelector<HTMLElement>('[data-composer] [contenteditable="true"]')?.focus();
      return;
    }
    if (action.type === 'stop-generation') {
      props.onStop();
      return;
    }
    if (action.type === 'previous-task' || action.type === 'next-task') {
      const sessionId = adjacentSessionId(
        { ...state, sessions },
        action.type === 'next-task' ? 1 : -1,
      );
      if (sessionId !== undefined) {
        dispatch({ type: 'select-session', sessionId });
      }
      return;
    }
    if (action.type === 'toggle-fullscreen') {
      void toggleFullscreen().catch(() => {
        void appMessage().error('无法切换全屏，请使用窗口菜单重试。');
      });
    }
  };

  return (
    <CommandPalette
      open={open}
      shortcuts={state.appShortcuts}
      workspaceId={state.workspaceId}
      sessions={sessions}
      workspaces={props.workspaces}
      files={files}
      {...(filesTitle === undefined ? {} : { filesTitle })}
      {...(props.primaryRoutes === undefined ? {} : { primaryRoutes: props.primaryRoutes })}
      {...(props.pluginsOrder === undefined ? {} : { pluginsOrder: props.pluginsOrder })}
      busy={props.busy}
      currentSessionId={state.currentSessionId ?? undefined}
      scheme={state.scheme}
      filesUnavailable={filesUnavailable}
      onClose={() => dispatch({ type: 'close-palette' })}
      onAction={run}
      {...(bridge === undefined
        ? {}
        : {
            searchContent,
            onExpandScope: async (signal) => {
              const result = await loadWider(bridge, sources);
              if (!signal.aborted) {
                setWider(result);
              }
            },
          })}
    />
  );
}

/** 正文搜索一次至多要回多少处命中（宿主单页上限）。 */
const CONTENT_HIT_LIMIT = 100;

/**
 * 命令面板的正文搜索走宿主既有的 `history.search`（与「搜索任务正文」同一条 RPC）。
 * 只取面板用得上的三样：哪条任务、在哪个工作区、命中处那一截原文。
 */
export function taskContentSearch(bridge: HostBridge): SearchTaskContent {
  return async (query, workspaceIds) => {
    const result = (await bridge.call('history.search', {
      query,
      pageSize: CONTENT_HIT_LIMIT,
      ...(workspaceIds === undefined ? {} : { workspaceIds: [...workspaceIds] }),
    })) as {
      readonly items?: readonly {
        readonly ref: { readonly workspaceId: string; readonly sessionId: string };
        readonly snippet: string;
      }[];
    };
    return (result.items ?? []).map((item) => ({
      workspaceId: item.ref.workspaceId,
      sessionId: item.ref.sessionId,
      snippet: item.snippet,
    }));
  };
}

/** 面板那一档至多拉回多少份文件（与此前文件页上限同值）。 */
const PALETTE_FILE_LIMIT = 2000;

/** 文件那一档的标题：来源登记的标题；多份来源时以「、」相连，一份都没有即不出这一组。 */
export function paletteFilesTitleOf(sources: readonly FileSource[]): string | undefined {
  const titles = [...new Set(sources.map((source) => source.title))];
  return titles.length === 0 ? undefined : titles.join('、');
}

/**
 * 首版唯一的慢查询：跨工作区再拉一次任务与文件。**失败抛给面板**，由它降级到当前
 * 工作区已有的结果并给出重试（design.md D5）。
 */
async function loadWider(
  bridge: HostBridge,
  sources: readonly FileSource[],
): Promise<{
  readonly sessions: readonly UiSession[];
  readonly files: readonly FileEntry[];
}> {
  const [listed, page] = await Promise.all([
    bridge.call('session.list'),
    // 带上限：这一问跨所有工作区，实测有来源是 61,162 条 / 40 MB。
    sources.length === 0
      ? Promise.resolve({ entries: [], omitted: 0 })
      : listFiles(bridge, sources, { limit: PALETTE_FILE_LIMIT }),
  ]);
  return { sessions: asSessions(listed), files: page.entries };
}

/**
 * 给单空间那一档的条目**盖上出处**：面板按范围过滤时逐行比对这个字段，不盖的话
 * 每一行都是 `undefined`，与当前工作区比不上，**整批被静默滤掉**，文件那一格恒为 0
 * ——而它看起来只是"这个工作区没有文件"，不像一处接线断了。
 */
export function stampWorkspace(
  rows: readonly FileEntry[],
  workspaceId: string,
): readonly FileEntry[] {
  return rows.map((row) => (row.workspaceId === undefined ? { ...row, workspaceId } : row));
}

/** 两份列表按标识合一，先到的那一份优先——本地那份带着实时状态。 */
function mergeById<T>(
  primary: readonly T[],
  extra: readonly T[],
  idOf: (one: T) => string,
): readonly T[] {
  const seen = new Set(primary.map(idOf));
  return [...primary, ...extra.filter((one) => !seen.has(idOf(one)))];
}
