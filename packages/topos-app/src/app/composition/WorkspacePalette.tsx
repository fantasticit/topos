import { useEffect, useMemo, useState } from 'react';

import type { AppAction, AppState } from '@/app/composition/app-state.js';
import type { HostActions } from '@/app/composition/host-actions.js';
import { adjacentSessionId } from '@/app/routing/use-app-shortcuts.js';
import {
  CommandPalette,
  type PaletteAction,
  type PaletteFile,
} from '@/features/command-palette/index.js';
import type { UiSession } from '@/features/conversation/model/index.js';
import { asSessions } from '@/features/conversation/data/index.js';
import {
  LIBRARY_PAGE_LIMIT,
  loadAllArtifacts,
  loadWorkspaceArtifacts,
} from '@/features/library/data/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { appMessage } from '@/shared/ui/app-statics.js';
import type { LibraryRow } from '@/platform/host/contracts/artifact-listings.js';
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
  readonly library: readonly LibraryRow[];
  /**
   * 没有它，"扩大到全部工作区"那一行**仍然摆在那儿**（它由 `paletteExtras` 无条件产出），
   * 只是按下去不会有新数据进来；当前工作区的产物也拉不到，「我的文件」那一格只剩当前
   * 任务产出的那几件。面板其余部分照常工作。
   */
  readonly bridge?: HostBridge | undefined;
  readonly actions?: HostActions | undefined;
  readonly busy: boolean;
  readonly onSelectWorkspace: (workspaceId: string) => void;
  /** 打开一件产物的预览。**收整行**，不收 id——出处与名字都跟着行走。 */
  readonly onOpenFile: (row: LibraryRow) => void;
  readonly onNew: () => void;
  readonly onStop: () => void;
  readonly onToggleSidebar: () => void;
  readonly onToggleArtifacts: () => void;
}) {
  const { state, dispatch, bridge } = props;
  /*
   * 扩大到全部工作区之后多出来的那些行。**单独存一格**，不混进 live 状态：
   * 它是一次性的搜索结果，不是这个工作区的真实列表；混进去会让侧边栏也跟着长出
   * 别的工作区的任务。
   */
  const [wider, setWider] = useState<{
    readonly sessions: readonly UiSession[];
    readonly files: readonly LibraryRow[];
  }>({ sessions: [], files: [] });
  /**
   * 当前工作区里的产物。
   *
   * **不能只吃 `props.library`**：那一份是"当前这条任务产出的那几件"
   * （`use-session-library.ts` 按 `sessionId` 拉的），而面板明说它在按文件名搜这个
   * 工作区——用两份不同量级的数据说同一句话，用户搜上周那个文件会被告知"未找到"。
   *
   * 在面板打开的那一刻问一次，不在启动时：那次全量是 main 刚刚为性能拿掉的东西。
   */
  const [workspaceFiles, setWorkspaceFiles] = useState<readonly LibraryRow[]>([]);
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
    if (bridge === undefined || state.workspaceId === '') {
      setWorkspaceFiles([]);
      return undefined;
    }
    let dropped = false;
    const workspaceId = state.workspaceId;
    void loadWorkspaceArtifacts(bridge, workspaceId)
      .then((files) => {
        // 应答回来时面板可能已经关了，或者人已经切走了工作区。
        if (dropped) {
          return;
        }
        /*
         * **出处要自己盖上。** 单空间那一档（`library.search`）的行**不带 `workspaceId`**
         * ——宿主知道问的是哪个空间，行里不重复写（`library-rpc.ts` 的 `artifactRowOf`）。
         * 而面板按范围过滤时逐行比对这个字段：不盖的话每一行都是 `undefined`，
         * 与当前工作区比不上，**整批被静默滤掉**，「我的文件」那一格恒为 0。
         *
         * 跨工作区那份（`library.search-all`）宿主会写出处，原样用它的。
         */
        setWorkspaceFiles(stampWorkspace(files, workspaceId));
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
  }, [open, bridge, state.workspaceId]);

  /*
   * 两份合并按来源记住：面板随根组件每帧重渲，而文件表可能上万行——每帧合并一遍、再各
   * 映射一遍，面板里那层记忆也跟着每帧失效。
   */
  const sessions = useMemo(
    () => mergeById(props.sessions, wider.sessions, (one) => one.sessionId),
    [props.sessions, wider.sessions],
  );
  const rows = useMemo(
    () =>
      mergeById(
        mergeById(props.library, workspaceFiles, (one) => one.id),
        wider.files,
        (one) => one.id,
      ),
    [props.library, workspaceFiles, wider.files],
  );
  const files: readonly PaletteFile[] = useMemo(
    () =>
      rows.map((row) => ({
        id: row.id,
        name: row.name,
        at: row.createdAt,
        ...(row.workspaceId === undefined ? {} : { workspaceId: row.workspaceId }),
      })),
    [rows],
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
      // 别处的文件要把出处一起交出去，否则宿主拿当前工作区去查这个 id。
      void props.actions?.revealArtifact(action.fileId, action.workspaceId);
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
      busy={props.busy}
      currentSessionId={state.currentSessionId ?? undefined}
      scheme={state.scheme}
      filesUnavailable={filesUnavailable}
      onClose={() => dispatch({ type: 'close-palette' })}
      onAction={run}
      {...(bridge === undefined
        ? {}
        : {
            onExpandScope: async () => {
              setWider(await loadWider(bridge));
            },
          })}
    />
  );
}

/**
 * 首版唯一的慢查询：跨工作区再拉一次任务与产物。**失败抛给面板**，由它降级到当前
 * 工作区已有的结果并给出重试（design.md D5）。
 */
async function loadWider(bridge: HostBridge): Promise<{
  readonly sessions: readonly UiSession[];
  readonly files: readonly LibraryRow[];
}> {
  const [listed, artifacts] = await Promise.all([
    bridge.call('session.list'),
    // 带上限：这一问跨所有工作区，实测有资料库是 61,162 条 / 40 MB。
    loadAllArtifacts(bridge, { limit: LIBRARY_PAGE_LIMIT }),
  ]);
  return { sessions: asSessions(listed), files: artifacts.rows };
}

/**
 * 给单空间那一档的产物行**盖上出处**。
 *
 * `library.search` 的行不带 `workspaceId`——宿主知道问的是哪个空间，行里不重复写
 * （`library-rpc.ts` 的 `artifactRowOf`）。而面板按范围过滤时逐行比对这个字段：不盖的话
 * 每一行都是 `undefined`，与当前工作区比不上，**整批被静默滤掉**，「我的文件」那一格
 * 恒为 0——而它看起来只是"这个工作区没有文件"，不像一处接线断了。
 *
 * 跨工作区那份（`library.search-all`）宿主会写出处，原样用它的。
 */
export function stampWorkspace(
  rows: readonly LibraryRow[],
  workspaceId: string,
): readonly LibraryRow[] {
  return rows.map((row) => ({ ...row, workspaceId }));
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
