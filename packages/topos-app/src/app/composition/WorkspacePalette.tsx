import { message } from 'antd';
import { useState } from 'react';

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
import { loadAllArtifacts } from '@/features/library/data/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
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
  /** 没有它就没有"扩大到全部工作区"那一行——面板照常工作，只是范围收在当前工作区。 */
  readonly bridge?: HostBridge | undefined;
  readonly actions?: HostActions | undefined;
  readonly busy: boolean;
  readonly onSelectWorkspace: (workspaceId: string) => void;
  readonly onNew: () => void;
  readonly onStop: () => void;
  readonly onToggleSidebar: () => void;
  readonly onToggleArtifacts: () => void;
  readonly onOpenFile: (id: string) => void;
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

  const sessions = mergeById(props.sessions, wider.sessions, (one) => one.sessionId);
  const files: readonly PaletteFile[] = mergeById(props.library, wider.files, (one) => one.id).map(
    (row) => ({
      id: row.id,
      name: row.name,
      at: row.createdAt,
      ...(row.workspaceId === undefined ? {} : { workspaceId: row.workspaceId }),
    }),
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
    if (action.type === 'open-session' || action.type === 'focus-sidebar-session') {
      dispatch({ type: 'select-session', sessionId: action.sessionId });
      return;
    }
    if (action.type === 'select-workspace') {
      props.onSelectWorkspace(action.workspaceId);
      return;
    }
    if (action.type === 'open-file') {
      props.onOpenFile(action.fileId);
      return;
    }
    if (action.type === 'reveal-file') {
      void props.actions?.revealArtifact(action.fileId);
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
        void message.error('无法切换全屏，请使用窗口菜单重试。');
      });
    }
  };

  return (
    <CommandPalette
      open={state.overlay === 'palette'}
      shortcuts={state.appShortcuts}
      workspaceId={state.workspaceId}
      sessions={sessions}
      workspaces={props.workspaces}
      files={files}
      busy={props.busy}
      currentSessionId={state.currentSessionId ?? undefined}
      scheme={state.scheme}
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
    loadAllArtifacts(bridge),
  ]);
  return { sessions: asSessions(listed), files: artifacts };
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
