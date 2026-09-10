import type { AppState } from '@/app/composition/app-state.js';
import { type AppAction } from '@/app/composition/app-state.js';
import type { HostActions } from '@/app/composition/host-actions.js';
import { useAppShortcuts } from '@/app/routing/use-app-shortcuts.js';
import { latestArtifactOf, runInFlight } from '@/features/conversation/model/index.js';
import { openLibraryRow, type RetrievedPayload } from '@/features/library/index.js';
import {
  libraryIndexOf,
  libraryItemOf,
  type ArtifactExplanation,
} from '@/features/library/model/index.js';
import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';
import { useCompactViewport } from '@/shared/lib/use-compact-viewport.js';
import { message } from 'antd';
import { useEffect, useMemo, useState } from 'react';
interface WorkspaceNavigationInput {
  library: readonly LibraryRow[];
  onRetrieve: (
    id: string,
    workspaceId?: string,
  ) => Promise<{ mediaType: string; bytes: string } | undefined>;
  actions?: HostActions | undefined;
  onStop: () => void;
  current: AppState['sessions'][number] | undefined;
  state: AppState;
  dispatch: (action: AppAction) => void;
  onNew: () => void;
}
export function useWorkspaceNavigation(props: WorkspaceNavigationInput) {
  const { state, dispatch } = props;
  const { onNew } = props;
  const [pane, setPane] = useState<HTMLDivElement | null>(null);
  const compactViewport = useCompactViewport();
  const [compactSidebarOpen, setCompactSidebarOpen] = useState(false);
  const [transcriptPreview, setTranscriptPreview] = useState<{
    readonly sessionId: string | null;
    readonly item: RetrievedPayload & { id: string; name: string };
  } | null>(null);
  const [transcriptExplanation, setTranscriptExplanation] = useState<{
    readonly sessionId: string | null;
    readonly value: ArtifactExplanation;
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
   * （`props.library`）——而命令面板递过来的文件多半**不在**那份里（它搜的是整个
   * 工作区）。查不到就落到一个只有 id 的兜底行，预览标题于是印着裸产物标识而不是文件名。
   */
  const openArtifactRow = (item: LibraryRow) => {
    const sessionId = state.currentSessionId;
    void openLibraryRow(
      item,
      {
        // 行自己知道它在哪个工作区；别处的文件靠这一格才取得到内容。
        onRetrieve: (id) => props.onRetrieve(id, item.workspaceId),
        ...(props.actions === undefined ? {} : { onExplain: props.actions.explainArtifact }),
      },
      (value) => setTranscriptPreview(value === null ? null : { sessionId, item: value }),
      (value) => setTranscriptExplanation(value === null ? null : { sessionId, value }),
    );
  };
  /*
   * **按标识查一条，用表不用扫。** 这一路挂在"点开转录里的一行产物"上：从前每点
   * 一次就把整份产物表 `find` 一遍，而实测那份表有 61,094 行。表按行数组记忆一次，
   * 一次重画只建一次（全文在 `library-index.ts`）。
   */
  const libraryIndex = useMemo(() => libraryIndexOf(props.library), [props.library]);
  const openTranscriptArtifact = (id: string) => openArtifactRow(libraryItemOf(id, libraryIndex));
  const [searchOpen, setSearchOpen] = useState(false);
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
        setSearchOpen(true);
      }
    },
    onArtifacts: () => {
      if (visiblePreview !== null) {
        setTranscriptPreview(null);
        return;
      }
      const artifact = latestArtifactOf(props.library, state.currentSessionId);
      if (artifact === undefined) {
        // 按键已经被 preventDefault 吃掉，这里不出声就等于快捷键坏了。
        void message.info('还没有可查看的产物文件。任务生成文件后，用这个快捷键即可在此打开。');
        return;
      }
      openTranscriptArtifact(artifact.id);
    },
    onStop: props.onStop,
  };
  const busy = runInFlight(props.current?.phase);
  useAppShortcuts({ state, dispatch, ...commands, busy });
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
    activeExplanation,
    sidebarCollapsed,
    sidebarState,
    openTranscriptArtifact,
    openArtifactRow,
    commands,
    busy,
    searchOpen,
    setSearchOpen,
    setTranscriptPreview,
    setTranscriptExplanation,
  };
}

function visibleTranscriptPreview(
  preview: {
    readonly sessionId: string | null;
    readonly item: RetrievedPayload & { id: string; name: string };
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
