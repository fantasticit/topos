import { WAIT_FEEDBACK_DELAY_MS } from '@topos/ui/shared/ui/use-wait-indicator.js';
import type { AppState } from '@/app/composition/app-state.js';
import { type AppAction } from '@/app/composition/app-state.js';
import { useAppShortcuts, type TaskShortcutCommands } from '@/app/routing/use-app-shortcuts.js';
import { latestSessionFileOf, runInFlight } from '@/features/conversation/model/index.js';
import { visiblePagePreview, type PagePreviewState } from '@/features/conversation/index.js';
import type { FileExplanation } from '@/features/file-preview/index.js';
import { openFileTarget, type FileEntry, type OpenedFile } from '@/features/file-sources/index.js';
import type { ConversationFilePorts } from '@/app/composition/use-conversation-files.js';
import { useCompactViewport } from '@/shared/lib/use-compact-viewport.js';
import { appMessage } from '@/shared/ui/app-statics.js';
import { useCallback, useEffect, useRef, useState } from 'react';
/** 按键已经被 preventDefault 吃掉，没有产物时不出声就等于快捷键坏了。 */
const NO_ARTIFACT_NOTICE = '还没有可查看的产物文件。任务生成文件后，用这个快捷键即可在此打开。';

interface WorkspaceNavigationInput {
  files: readonly FileEntry[];
  /** 宿主接管下来的那个本机网页（`live-state.ts` 的 `pagePreview`）。 */
  pagePreview?: PagePreviewState | null | undefined;
  /** 对话里打开文件的那几个口子，一律按 owner 路由（`use-conversation-files.ts`）。 */
  fileActions: ConversationFilePorts;
  onStop: () => void;
  current: AppState['sessions'][number] | undefined;
  state: AppState;
  dispatch: (action: AppAction) => void;
  onNew: () => void;
  /** 侧栏任务的快捷键（U22），由 `use-sidebar-tasks.ts` 给出。 */
  taskCommands?: TaskShortcutCommands | undefined;
}
export function useWorkspaceNavigation(props: WorkspaceNavigationInput) {
  const { state, dispatch } = props;
  const { onNew } = props;
  const [pane, setPane] = useState<HTMLDivElement | null>(null);
  const compactViewport = useCompactViewport();
  const [compactSidebarOpen, setCompactSidebarOpen] = useState(false);
  const [transcriptPreview, setTranscriptPreview] = useState<{
    readonly sessionId: string | null;
    readonly item: OpenedFile;
  } | null>(null);
  const [pendingPreview, setPendingPreview] = useState<{
    sessionId: string | null;
    value: string;
  } | null>(null);
  const previewRequest = useRef(0);
  const page = usePagePreview(props.pagePreview ?? null, state.currentSessionId, state.route);
  const [transcriptExplanation, setTranscriptExplanation] = useState<{
    readonly sessionId: string | null;
    readonly value: FileExplanation;
  } | null>(null);
  const visiblePreview = visibleTranscriptPreview(
    transcriptPreview,
    state.currentSessionId,
    state.route,
  );
  const activeExplanation = sessionValue(transcriptExplanation, state.currentSessionId);
  const sidebarCollapsed = compactViewport ? !compactSidebarOpen : state.sidebarCollapsed;
  const sidebarState =
    sidebarCollapsed === state.sidebarCollapsed ? state : { ...state, sidebarCollapsed };
  /**
   * 拿着**整行**去开预览。
   *
   * 与 `openTranscriptArtifact` 的分工：那一条只有 id，得回查当前会话那份产物清单
   * （`props.files`）——而命令面板递过来的文件多半**不在**那份里（它搜的是整个
   * 工作区）。查不到就落到一个只有 id 的兜底行，预览标题于是印着裸产物标识而不是文件名。
   */
  const { openFileEntry, openTranscriptArtifact } = fileOpenersOf(
    props.fileActions,
    state.currentSessionId,
    setTranscriptPreview,
    setTranscriptExplanation,
    setPendingPreview,
    previewRequest,
  );
  const search = useTranscriptSearch();
  /*
   * **这几条动作有两个消费者**：快捷键那一层，与命令面板里同名的那几条命令。
   * 提出来给两边共用，而不是各写一份——同一条命令在两处做的事不一样是迟早的，
   * 且没有任何东西会报错（`session-time.ts` 同一条理由）。
   */
  const commands = {
    onNew: () => {
      setCompactSidebarOpen(false);
      onNew();
    },
    toggleSidebar: () => {
      if (compactViewport) {
        setCompactSidebarOpen((open) => !open);
      } else {
        dispatch({ type: 'sidebar', collapsed: !state.sidebarCollapsed });
      }
    },
    onFind: () => {
      if (state.route === 'transcript') {
        search.setSearchOpen(true);
      }
    },
    onArtifacts: () => {
      if (visiblePreview !== null) {
        setTranscriptPreview(null);
        return;
      }
      const latest = latestSessionFileOf(props.files, state.currentSessionId);
      if (latest === undefined) {
        void appMessage().info(NO_ARTIFACT_NOTICE);
        return;
      }
      openFileEntry(latest);
    },
    onStop: props.onStop,
  };
  const busy = runInFlight(props.current?.phase);
  useAppShortcuts({ state, dispatch, ...commands, busy, taskCommands: props.taskCommands });
  useEffect(() => {
    if (!compactViewport) {
      setCompactSidebarOpen(false);
    }
  }, [compactViewport]);

  return {
    pane,
    setPane,
    compactViewport,
    compactSidebarOpen,
    setCompactSidebarOpen,
    visiblePreview,
    visiblePending: sessionValue(pendingPreview, state.currentSessionId),
    visiblePage: page.visible,
    dismissPagePreview: page.dismiss,
    activeExplanation,
    sidebarCollapsed,
    sidebarState,
    openTranscriptArtifact,
    openFileEntry,
    commands,
    busy,
    ...search,
    setTranscriptPreview: (value: typeof transcriptPreview) =>
      dismissPreview(previewRequest, setPendingPreview, setTranscriptPreview, value),
    setTranscriptExplanation,
  };
}

function dismissPreview<T>(
  request: { current: number },
  setPending: (value: null) => void,
  setPreview: (value: T) => void,
  value: T,
) {
  request.current += 1;
  setPending(null);
  setPreview(value);
}

/**
 * 那一格网页此刻立不立，以及"用户把它关掉了"这件事。
 *
 * 单独一个钩子不是为了好看：`useWorkspaceNavigation` 顶着 `max-lines-per-function`
 * 的 100 行硬顶，而这三行本来也自成一件事——它只认识一格网页与一条会话。
 */
function usePagePreview(page: PagePreviewState | null, sessionId: string | null, route: string) {
  /**
   * **用户关掉的是第几次打开。** 关掉之后它不能自己回来，但下一次打开要能立起来——
   * 哪怕地址一模一样（扩展能力重跑一遍是常事）。判据见 `visible-page-preview.ts`。
   */
  const [dismissed, setDismissed] = useState(0);
  return {
    visible: visiblePagePreview(page, dismissed, sessionId, route),
    /** 把宿主推来的这次打开记为已处理；固定浏览器自己的历史不会因此清空。 */
    dismiss: () => setDismissed(page?.opened ?? 0),
  };
}

/**
 * 对话内搜索的开关，以及它与转录之间的那根线：转录挂载时交出跳转入口
 * （`setTranscriptNavigator`），搜索结果据行标识调用（`revealTranscriptRow`）。
 * 入口钉成稳定身份，转录的 `memo` 不因它失效。
 */
function useTranscriptSearch() {
  const [searchOpen, setSearchOpen] = useState(false);
  const navigatorRef = useRef<((rowId: string) => void) | null>(null);
  const setTranscriptNavigator = useCallback((reveal: ((rowId: string) => void) | null) => {
    navigatorRef.current = reveal;
  }, []);
  const revealTranscriptRow = useCallback((rowId: string) => {
    navigatorRef.current?.(rowId);
  }, []);
  return { searchOpen, setSearchOpen, setTranscriptNavigator, revealTranscriptRow };
}

function visibleTranscriptPreview(
  preview: {
    readonly sessionId: string | null;
    readonly item: OpenedFile;
  } | null,
  sessionId: string | null,
  route: AppState['route'],
) {
  return route === 'transcript' ? sessionValue(preview, sessionId) : null;
}

function sessionValue<T>(
  entry: { readonly sessionId: string | null; readonly item?: T; readonly value?: T } | null,
  sessionId: string | null,
): T | null {
  if (entry === null || entry.sessionId !== sessionId) {
    return null;
  }
  return entry.item ?? entry.value ?? null;
}

/**
 * 打开文件的两种入口。命令面板与检视分区交上来的是整条条目（owner 与出处都跟着走）；
 * 转录与 `@` 提及交上来的只有 owner 给的不透明标识——按本会话见过的 owner 翻成引用，
 * 翻不出（谁都没见过它、或两个 owner 撞号）就不打开，不拿裸标识挨个去问来源。
 */
function fileOpenersOf(
  ports: ConversationFilePorts,
  sessionId: string | null,
  setPreview: (
    value: { readonly sessionId: string | null; readonly item: OpenedFile } | null,
  ) => void,
  setExplanation: (
    value: { readonly sessionId: string | null; readonly value: FileExplanation } | null,
  ) => void,
  setPending: (value: { sessionId: string | null; value: string } | null) => void,
  request: { current: number },
) {
  const openFile = (target: Parameters<typeof openFileTarget>[0]) => {
    const current = ++request.current;
    const timer = window.setTimeout(() => {
      if (current === request.current) {
        setPending({ sessionId, value: target.name });
      }
    }, WAIT_FEEDBACK_DELAY_MS);
    void openFileTarget(
      target,
      ports,
      (value) => {
        if (current === request.current) {
          setPreview(value === null ? null : { sessionId, item: value });
        }
      },
      (value) => {
        if (current === request.current) {
          setExplanation(value === null ? null : { sessionId, value });
        }
      },
    )
      .catch(() => {
        if (current === request.current) {
          setPreview(null);
          setExplanation(null);
          void appMessage().error('无法打开文件。请检查文件是否仍可用，或稍后重试。');
        }
      })
      .finally(() => {
        window.clearTimeout(timer);
        if (current === request.current) {
          setPending(null);
        }
      });
  };
  const openFileEntry = (entry: FileEntry) =>
    openFile({ ref: entry, name: entry.name, removed: entry.removed });
  const openTranscriptArtifact = (id: string) => {
    const ref = ports.refOf(id);
    if (ref === undefined) {
      return;
    }
    const entry = ports.entryOf(id);
    openFile({ ref, name: entry?.name ?? id, removed: entry?.removed });
  };
  return { openFileEntry, openTranscriptArtifact };
}
