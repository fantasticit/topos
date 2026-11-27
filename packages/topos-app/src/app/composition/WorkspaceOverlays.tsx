import { useTaskIslandEnabled } from '@/features/conversation/ui/tasks/TaskIsland.js';
import { interruptTurn } from '@/features/conversation/data/index.js';
import { SessionProgressNotifications } from './SessionProgressNotifications.js';
import type { AppAction, AppState } from '@/app/composition/app-state.js';
import type { HostActions } from '@/app/composition/host-actions.js';
import type { useWorkspaceNavigation } from '@/app/composition/use-workspace-navigation.js';
import { WorkspacePalette } from '@/app/composition/WorkspacePalette.js';
import { MAIN_ROUTES, PRIMARY_NAV_ORDER } from '@/app/routing/nav.js';
import { ConversationSearch } from '@/features/conversation/index.js';
import type { UiSession } from '@/features/conversation/model/index.js';
import { FileExplainOverlay } from '@/features/file-preview/index.js';
import type { ConversationFileState } from '@/app/composition/use-conversation-files.js';
import type { ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { ComponentProps } from 'react';

/**
 * 设置面板之外的那几层浮层：对话内搜索、命令面板、文件说明。
 *
 * **它们从 `AppWorkspace` 里搬出来**，理由与那个文件的 `max-lines` 一样直白——组合根
 * 越薄越好，而这三层彼此无关、也都不需要设置面板那一大堆端口。
 */
export function WorkspaceOverlays(props: {
  readonly state: AppState;
  readonly dispatch: (action: AppAction) => void;
  readonly sessions: readonly UiSession[];
  readonly workspaces: readonly ListedWorkspace[];
  readonly fileState: ConversationFileState;
  /** 侧栏那份插件入口；进一级的那几个也进命令面板的「前往」组。 */
  readonly pluginNav?: readonly {
    readonly id: string;
    readonly title: string;
    readonly iconName?: string;
    readonly primary: boolean;
    readonly order?: number | undefined;
  }[];
  readonly bridge?: HostBridge | undefined;
  readonly actions?: HostActions | undefined;
  readonly navigation: ReturnType<typeof useWorkspaceNavigation>;
  /** 转录行的类型跟着 `ConversationSearch` 走，不在这里另起一个名字。 */
  readonly transcriptRows: ComponentProps<typeof ConversationSearch>['rows'];
  readonly onSelectWorkspace: (workspaceId: string) => void;
  readonly onStop: () => void;
}) {
  const { navigation, bridge } = props;
  const islandEnabled = useTaskIslandEnabled();
  return (
    <>
      {!islandEnabled ? (
        <SessionProgressNotifications
          sessions={props.sessions}
          onStop={bridge === undefined ? undefined : (id) => interruptTurn(bridge, id)}
          visibleSession={
            props.state.route === 'transcript' && props.state.overlay === 'none'
              ? props.state.currentSessionId
              : null
          }
          onOpen={(session) => {
            props.dispatch({ type: 'close-settings' });
            if (props.state.workspaceId !== session.workspaceId) {
              props.onSelectWorkspace(session.workspaceId);
            }
            props.dispatch({ type: 'select-session', sessionId: session.sessionId });
          }}
        />
      ) : null}
      {navigation.searchOpen ? (
        <ConversationSearch
          rows={props.transcriptRows}
          onClose={() => navigation.setSearchOpen(false)}
        />
      ) : null}
      <WorkspacePalette
        state={props.state}
        dispatch={props.dispatch}
        sessions={props.sessions}
        workspaces={props.workspaces}
        files={props.fileState.files}
        fileSources={props.fileState.actions.sources}
        onRevealFile={props.fileState.actions.reveal}
        primaryRoutes={(props.pluginNav ?? [])
          .filter((one) => one.primary)
          .map((one) => ({
            id: one.id,
            title: one.title,
            icon: one.iconName,
            ...(one.order === undefined ? {} : { order: one.order }),
          }))}
        pluginsOrder={PRIMARY_NAV_ORDER.catalog}
        bridge={props.bridge}
        actions={props.actions}
        busy={navigation.busy}
        onSelectWorkspace={props.onSelectWorkspace}
        onOpenFile={navigation.openFileEntry}
        onNew={navigation.commands.onNew}
        onStop={props.onStop}
        onToggleSidebar={navigation.commands.toggleSidebar}
        onToggleArtifacts={navigation.commands.onArtifacts}
      />
      {navigation.activeExplanation === null ? null : (
        <FileExplainOverlay
          explained={navigation.activeExplanation}
          onClose={() => navigation.setTranscriptExplanation(null)}
        />
      )}
      <span data-main-routes={MAIN_ROUTES.join(',')} hidden />
    </>
  );
}
