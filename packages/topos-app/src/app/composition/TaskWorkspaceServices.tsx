import { SidebarSectionsProvider } from './SidebarSections.js';
import type { RuntimeTaskControlPort } from '@/features/conversation/model/task-runtime-controls.js';
import { TaskSidebar } from '@/features/conversation/ui/tasks/TaskSidebar.js';
import { TaskSessionProvider } from '@/features/conversation/ui/tasks/TaskSession.js';
import {
  ShellContributionsProvider,
  useShellContributions,
} from '@/app/shell/shell-contributions.js';
import { useStorageProtection } from './use-storage-protection.js';
import { useNavigationGuard } from '@/shared/ui/NavigationGuard.js';
import { useCallback, type ReactNode, type ComponentProps } from 'react';
import { AppOnboarding } from '@/app/onboarding/AppOnboarding.js';
import { NativeWindowControls } from '@/app/shell/WindowControls.js';
import { TaskRuntimeProvider, TaskIslandProvider } from '@/features/conversation/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import type { AppAction } from './app-state.js';
import type { LiveAction, LiveState } from './live-state.js';
import { createWorkspace, loadWorkspaceScope, reloadSessions } from './host-commands.js';
import { taskError } from '@/features/conversation/index.js';
import { missingSteps } from '@/app/onboarding/onboarding-steps.js';

export function TaskWorkspaceServices(props: {
  runtimeControls?: RuntimeTaskControlPort | undefined;
  bridge: HostBridge | undefined;
  workspaceId: string;
  sessionId: string | null;
  workspaces: readonly ListedWorkspace[];
  dispatch: (action: AppAction) => void;
  dispatchLive: (action: LiveAction) => void;
  children: ReactNode;
  live: LiveState;
  models: ComponentProps<typeof AppOnboarding>['models'];
  currentModelId: string | null;
  sidebarCollapsed?: boolean;
  sandboxMode?: 'read-only' | 'workspace-write' | 'danger-full-access';
  modelChannels: ComponentProps<typeof AppOnboarding>['modelChannels'];
  modelPurposeOptions: ComponentProps<typeof AppOnboarding>['modelPurposeOptions'];
}) {
  const { bridge, workspaceId, workspaces, dispatch, dispatchLive } = props;
  const requestLeave = useNavigationGuard();
  useStorageProtection({
    bridge,
    workspaceId,
    sessionId: props.sessionId,
    sessions: props.live.sessions,
    complete: props.live.bootstrapped && props.live.connected,
    report: (message) => dispatchLive({ type: 'error', message }),
  });
  const onboarding = {
    ...props.live,
    bridge,
    workspaces,
    models: props.models,
    currentModelId: props.currentModelId,
    modelChannels: props.modelChannels,
    modelPurposeOptions: props.modelPurposeOptions,
    dispatchLive,
  };
  const contributions = useShellContributions();
  const replaceHistory = useCallback(
    (
      envelope: import('@/platform/host/contracts/client-envelope.js').AgentEnvelope,
      rows: readonly import('@/features/conversation/model/transcript/transcript-types.js').GuiRow[],
    ) =>
      dispatchLive({ type: 'history-snapshot', sessionId: props.sessionId ?? '', envelope, rows }),
    [dispatchLive, props.sessionId],
  );

  const refresh = useCallback(
    async () =>
      bridge === undefined ? undefined : reloadSessions(bridge, workspaceId, dispatchLive),
    [bridge, workspaceId, dispatchLive],
  );
  const selectScope = useCallback(
    async (id: string) => {
      if (bridge === undefined) {
        throw new Error('后台服务尚未连接。请恢复连接后重试。');
      }
      await loadWorkspaceScope(bridge, id, dispatchLive);
      dispatch({ type: 'workspace', workspaceId: id });
    },
    [bridge, dispatchLive, dispatch],
  );
  const select = useCallback(
    async (id: string) => {
      await requestLeave(() => selectScope(id));
    },
    [requestLeave, selectScope],
  );
  const open = useCallback(
    (id: string, sessionId: string, draft?: string) => {
      void requestLeave(async () => {
        await selectScope(id);
        dispatch({ type: 'select-session', sessionId });
        if (draft !== undefined) {
          dispatch({ type: 'compose-prompt', text: draft });
        }
      }).catch((reason) => dispatchLive({ type: 'error', message: taskError(reason) }));
    },
    [requestLeave, selectScope, dispatch, dispatchLive],
  );
  const create = useCallback(
    async (id: string, root?: string) => {
      if (bridge === undefined) {
        throw new Error('后台服务尚未连接。请恢复连接后重试。');
      }
      await requestLeave(async () => {
        await createWorkspace(bridge, id, dispatchLive, root);
        dispatch({ type: 'workspace', workspaceId: id });
      });
    },
    [bridge, dispatchLive, dispatch, requestLeave],
  );
  const prefill = useCallback(
    (text: string) => {
      void requestLeave(() => dispatch({ type: 'compose-prompt', text }));
    },
    [dispatch, requestLeave],
  );
  const configureModel = useCallback(
    () => dispatch({ type: 'open-settings', pane: 'model' }),
    [dispatch],
  );
  const configureArchive = useCallback(
    () => dispatch({ type: 'open-settings', pane: 'archived' }),
    [dispatch],
  );
  const modelReady = !missingSteps({
    ...onboarding,
    displayName: onboarding.userName,
  }).includes('model');
  return (
    <TaskRuntimeProvider
      {...{
        bridge,
        workspaceId,
        workspaces,
        refresh,
        open,
        create,
        select,
        prefill,
        configureModel,
        configureArchive,
        modelReady,
      }}
    >
      <TaskIslandProvider>
        <TaskSessionProvider
          ref={{ workspaceId, sessionId: props.sessionId ?? '' }}
          rows={props.live.transcripts[props.sessionId ?? '']?.rows ?? []}
          runtimeControls={props.runtimeControls}
          sessions={props.live.sessions}
          modelProfileId={props.currentModelId}
          sandboxMode={props.sandboxMode ?? 'read-only'}
          phase={
            props.live.sessions.find((row) => row.sessionId === props.sessionId)?.phase ?? 'idle'
          }
          replace={replaceHistory}
        >
          <ShellContributionsProvider
            value={{
              ...contributions,
              beforeTasks: (
                <>
                  {contributions.beforeTasks}
                  <TaskSidebar collapsed={props.sidebarCollapsed ?? false} />
                </>
              ),
            }}
          >
            <SidebarSectionsProvider
              catalog={props.live.pluginCatalog}
              bridge={bridge}
              workspaceId={workspaceId}
              onOpen={(route) => dispatch({ type: 'route', route })}
            >
              <AppOnboarding {...onboarding} />
              <NativeWindowControls />
              {props.children}
            </SidebarSectionsProvider>
          </ShellContributionsProvider>
        </TaskSessionProvider>
      </TaskIslandProvider>
    </TaskRuntimeProvider>
  );
}
