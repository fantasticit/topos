import { AppOnboarding } from '@/app/onboarding/AppOnboarding.js';
import { missingSteps } from '@/app/onboarding/onboarding-steps.js';
import {
  ShellContributionsProvider,
  useShellContributions,
} from '@/app/shell/shell-contributions.js';
import { NativeWindowControls } from '@/app/shell/WindowControls.js';
import {
  taskError,
  TaskRuntimeProvider,
  TaskSessionProvider,
  TaskSidebar,
} from '@/features/conversation/index.js';
import type { RuntimeTaskControlPort } from '@/features/conversation/model/index.js';
import { useDesktopNavigation } from '@/platform/desktop/open-task-window.js';
import type { ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { AppearancePlatformPort } from '@/app/routing/PluginSurfaceHost.js';
import { useNavigationGuard } from '@/shared/ui/NavigationGuard.js';
import { useCallback, useState, type ComponentProps, type ReactNode } from 'react';
import type { AppAction } from './app-state.js';
import { createWorkspace, loadWorkspaceScope, reloadSessions } from './host-commands.js';
import type { LiveAction, LiveState } from './live-state.js';
import { SidebarSectionsProvider } from './SidebarSections.js';
import { useStorageProtection } from './use-storage-protection.js';

export function TaskWorkspaceServices(props: {
  navigate: (
    location: import('@/app/shell/use-navigation-history.js').NavigationLocation,
  ) => Promise<boolean>;
  runtimeControls?: RuntimeTaskControlPort | undefined;
  bridge: HostBridge | undefined;
  appearance: AppearancePlatformPort | undefined;
  workspaceId: string;
  sessionId: string | null;
  activeRoute: string;
  /** 缺省即主窗口；任务窗口传 `false`。 */
  mainWindow?: boolean;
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
  const [onboardingOpen, setOnboardingOpen] = useState(false);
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
      rows: readonly import('@/features/conversation/model/index.js').GuiRow[],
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
  const openSettings = useCallback(
    (pane?: string, section?: string) =>
      dispatch({
        type: 'open-settings',
        ...(pane === undefined ? {} : { pane }),
        ...(section === undefined ? {} : { section }),
      }),
    [dispatch],
  );
  /*
   * 菜单栏摘要、系统通知、深链接经原生壳请主窗口打开任务或设置页。任务窗口（U20）不取这份：
   * 原生壳只把导航交给主窗口，任务窗口去取会把主窗口就绪前记下的那一次请求截走。
   */
  useDesktopNavigation({
    openTask: open,
    openSettings,
    ready: bridge !== undefined && props.mainWindow !== false,
  });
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
      <AppOnboarding
        {...onboarding}
        onOpenChange={setOnboardingOpen}
        onOpenModelSettings={(section) =>
          dispatch({ type: 'open-settings', pane: 'model', section })
        }
      />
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
            taskContent: (
              <>
                {contributions.taskContent}
                <TaskSidebar collapsed={props.sidebarCollapsed ?? false} />
              </>
            ),
          }}
        >
          <SidebarSectionsProvider
            catalog={props.live.pluginCatalog}
            bridge={bridge}
            appearance={props.appearance}
            workspaceId={workspaceId}
            sessionId={props.sessionId}
            activeRoute={props.activeRoute}
            onOpenSession={async (sessionId) => {
              const accepted = await props.navigate({
                route: 'transcript',
                workspaceId,
                sessionId,
              });
              if (!accepted) {
                throw new DOMException('已取消打开对话。', 'AbortError');
              }
            }}
            onOpen={(route) => dispatch({ type: 'route', route })}
          >
            <div
              data-workspace-content
              hidden={onboardingOpen}
              inert={onboardingOpen}
              style={{ display: onboardingOpen ? 'none' : 'contents' }}
            >
              <NativeWindowControls />
              {props.children}
            </div>
          </SidebarSectionsProvider>
        </ShellContributionsProvider>
      </TaskSessionProvider>
    </TaskRuntimeProvider>
  );
}
