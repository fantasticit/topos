import { useStorageProtection } from './use-storage-protection.js';
import { useCallback, type ReactNode, type ComponentProps } from 'react';
import { AppOnboarding } from '@/app/onboarding/AppOnboarding.js';
import { NativeWindowControls } from '@/app/shell/WindowControls.js';
import { FolderOpen } from '@phosphor-icons/react';
import { ActionButton } from '@topos/ui/v6.js';
import { TaskRuntimeProvider } from '@/features/conversation/ui/tasks/TaskRuntime.js';
import { TaskIslandProvider } from '@/features/conversation/ui/tasks/TaskIsland.js';
import {
  ShellContributionsProvider,
  useShellContributions,
} from '@/app/shell/shell-contributions.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import type { AppAction } from './app-state.js';
import type { LiveAction, LiveState } from './live-state.js';
import { createWorkspace, loadWorkspaceScope, reloadSessions } from './host-commands.js';
import { taskError } from '@/features/conversation/ui/tasks/TaskRuntime.js';
import { missingSteps } from '@/app/onboarding/onboarding-steps.js';

export function TaskWorkspaceServices(props: {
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
  modelChannels: ComponentProps<typeof AppOnboarding>['modelChannels'];
  modelPurposeOptions: ComponentProps<typeof AppOnboarding>['modelPurposeOptions'];
}) {
  const { bridge, workspaceId, workspaces, dispatch, dispatchLive } = props;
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
  const refresh = useCallback(
    async () =>
      bridge === undefined ? undefined : reloadSessions(bridge, workspaceId, dispatchLive),
    [bridge, workspaceId, dispatchLive],
  );
  const select = useCallback(
    async (id: string) => {
      if (bridge === undefined) {
        throw new Error('后台服务尚未连接。请恢复连接后重试。');
      }
      await loadWorkspaceScope(bridge, id, dispatchLive);
      dispatch({ type: 'workspace', workspaceId: id });
    },
    [bridge, dispatchLive, dispatch],
  );
  const open = useCallback(
    (id: string, sessionId: string) => {
      void select(id)
        .then(() => dispatch({ type: 'select-session', sessionId }))
        .catch((reason) => dispatchLive({ type: 'error', message: taskError(reason) }));
    },
    [select, dispatch, dispatchLive],
  );
  const create = useCallback(
    async (id: string, root?: string) => {
      if (bridge === undefined) {
        throw new Error('后台服务尚未连接。请恢复连接后重试。');
      }
      await createWorkspace(bridge, id, dispatchLive, root);
      dispatch({ type: 'workspace', workspaceId: id });
    },
    [bridge, dispatchLive, dispatch],
  );
  const prefill = useCallback(
    (text: string) => dispatch({ type: 'compose-prompt', text }),
    [dispatch],
  );
  const configureModel = useCallback(
    () => dispatch({ type: 'open-settings', pane: 'model' }),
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
        modelReady,
      }}
    >
      <TaskIslandProvider>
        <ShellContributionsProvider
          value={{
            ...contributions,
            beforeTasks: (
              <>
                {contributions.beforeTasks}
                <ActionButton
                  emphasis="tool"
                  icon={<FolderOpen />}
                  onClick={() => dispatch({ type: 'route', route: 'workspaces' })}
                >
                  工作区
                </ActionButton>
              </>
            ),
          }}
        >
          <AppOnboarding {...onboarding} />
          <NativeWindowControls />
          {props.children}
        </ShellContributionsProvider>
      </TaskIslandProvider>
    </TaskRuntimeProvider>
  );
}
