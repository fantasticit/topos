import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ClientNotificationsContext } from './plugin-surface-notifications.js';

import styles from './plugin-surface-host.module.css';
import { appearanceCanReveal } from './plugin-surface-appearance-ready.js';
import type { SurfaceTopicBridge } from './plugin-surface-topics.js';
import { useSurfaceOwnRoutes, useSurfacePanelOpener } from './plugin-surface-panel-context.js';
import { SURFACE_LOAD_TIMEOUT_MS, type SurfaceFailureReason } from './plugin-surface-load.js';
import { PluginSurfaceEmbedded } from './PluginSurfaceEmbedded.js';
import type { EmbeddedSurfaceModule } from './EmbeddedPluginSurface.js';
import { useProcessGrantPrompt } from './plugin-surface-process-grants.js';
import { performRequest } from './plugin-surface-request.js';
import { useFolderPickerWithError } from '@/shared/ui/FolderPickerProvider.js';
import type { PluginSurfaceHostProps, SurfacePlatform } from './plugin-surface-host-types.js';
import { pluginSurfaceUrl } from './plugin-surface-session.js';
import { LoadingSurface } from './plugin-surface-loading.js';
import { afterFirstPaint } from './plugin-surface-after-paint.js';
import { useSurfaceAppearanceIntent } from './surface-appearance-intent.js';
import { runSurfaceRequest, useSurfaceActivity } from './plugin-surface-activity.js';
import { assembleSurfacePlatform } from './plugin-surface-platform.js';
import { FailedState, SurfaceState } from './PluginSurfaceStates.js';
import { useSurfaceSession } from './use-surface-session.js';
import { useSurfaceChannel, type SurfaceReadyState } from './use-surface-channel.js';
import type { AppearanceConfirmation } from './plugin-surface-appearance-ready.js';

export { DisabledRouteState } from './PluginSurfaceStates.js';
export type { AppearancePlatformPort } from './plugin-surface-appearance.js';

export function PluginSurfaceHost(props: PluginSurfaceHostProps) {
  const appearanceIntent = useSurfaceAppearanceIntent();
  const appearanceIntentRef = useRef(appearanceIntent);
  appearanceIntentRef.current = appearanceIntent;
  const folderPicker = useFolderPickerWithError();
  const frame = useRef<HTMLIFrameElement>(null);
  const topicBridge = useRef<SurfaceTopicBridge | undefined>(undefined);
  const visible = props.visible !== false;
  const [readyState, setReadyState] = useState<SurfaceReadyState>(null);
  const {
    session,
    sessionToken: leaseToken,
    failure,
    setFailure,
    attempt,
    retry,
    connected,
    previewOrigin,
    bridge,
  } = useSurfaceSession({
    active: props.active,
    visible,
    bridge: props.bridge,
    surface: props.surface,
    onReset: () => setReadyState(null),
  });
  // 断连冻结期间与隐藏同样处理：不收平台请求、释放主题订阅；换绑成功后恢复并要求界面重新同步。
  const activity = useSurfaceActivity(
    props.active,
    visible && (session === null || connected),
    topicBridge,
  );
  const sessionToken = useMemo(
    () => (leaseToken === undefined ? undefined : () => activity.run(leaseToken)),
    [leaseToken, activity],
  );
  const currentSurface = useRef(props.surface);
  currentSurface.current = props.surface;
  const processGrants = useProcessGrantPrompt(
    props.bridge,
    props.surface.pluginId,
    props.active && visible,
  );
  const report = useRef(props.onReport);
  report.current = props.onReport;
  const dismiss = useRef(props.onDismiss);
  dismiss.current = props.onDismiss;
  const platform = useRef<SurfacePlatform>({});
  const openPanel = useSurfacePanelOpener();
  const ownRoutes = useSurfaceOwnRoutes()?.(props.surface.pluginId);
  const assembledPlatform = assembleSurfacePlatform(
    props,
    ownRoutes,
    openPanel,
    processGrants.authorize,
    folderPicker,
  );
  platform.current = {
    ...assembledPlatform,
    clientNotifications: useContext(ClientNotificationsContext),
  };
  const focusAfterRetry = useRef(false);
  const frameLoaded = useRef(false);
  const appearanceReady = useRef<AppearanceConfirmation>(null);
  const latestAppearanceRevision = useRef(0);
  const revisionRequired = useRef(false);
  const revealed = useRef(false);
  /**
   * 嵌入式界面挂载完成后先在隐藏状态下画过两帧再揭开：页签、分段控件等要在挂载后的第一帧
   * 量过尺寸才显示文字，立即揭开会露出缺了这些控件的半成品，看起来是闪一下。
   */
  const embeddedReveal = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => embeddedReveal.current?.(), [session]);
  const instances = useRef(props.instances);
  instances.current = props.instances;
  const pushInstances = useRef<((value: NonNullable<typeof props.instances>) => void) | undefined>(
    undefined,
  );
  useEffect(() => {
    if (props.instances !== undefined) {
      pushInstances.current?.(props.instances);
    }
  }, [props.instances]);
  useEffect(() => topicBridge.current?.refresh());
  const onFailure = useRef(props.onFailure);
  onFailure.current = props.onFailure;

  useEffect(() => {
    if (failure !== null) {
      onFailure.current?.(failure);
    }
  }, [failure]);

  const ready =
    session !== null &&
    readyState !== null &&
    readyState.nonce === session.nonce &&
    (session.execution === 'embedded' ||
      revealed.current ||
      appearanceCanReveal(
        document.documentElement,
        readyState.appearance,
        revisionRequired.current ? latestAppearanceRevision.current : undefined,
        appearanceIntent,
      ));
  useLayoutEffect(() => {
    if (!ready || session?.execution === 'embedded' || revealed.current) {
      return;
    }
    const canReveal = () =>
      appearanceCanReveal(
        document.documentElement,
        readyState?.appearance ?? null,
        revisionRequired.current ? latestAppearanceRevision.current : undefined,
        appearanceIntentRef.current,
      );
    if (!canReveal()) {
      setReadyState(null);
      return;
    }
    return afterFirstPaint(() => {
      revealed.current = canReveal();
    });
  }, [appearanceIntent, ready, readyState, session]);

  const loading =
    props.active && props.bridge !== undefined && visible && failure === null && !ready;
  useEffect(() => {
    if (!loading) {
      return;
    }
    // 缓存页面隐藏期间暂停加载计时；重新显示后给仍未就绪的页面完整时限。
    const timer = setTimeout(() => {
      setFailure((previous) => previous ?? 'timeout');
    }, SURFACE_LOAD_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [attempt, loading, props.bridge, props.surface.id, props.surface.pluginId, setFailure]);

  useSurfaceChannel({
    frame,
    session,
    bridge,
    surface: props.surface,
    currentSurface,
    activity,
    sessionToken,
    topicBridge,
    report,
    dismiss,
    platform,
    appearanceIntent: appearanceIntentRef,
    reveal: { frameLoaded, appearanceReady, latestAppearanceRevision, revisionRequired, revealed },
    setReadyState,
    instances,
    pushInstances,
  });

  if (!props.active) {
    return null;
  }
  const failed = (reason: SurfaceFailureReason) => (
    <FailedState
      reason={reason}
      title={props.surface.title}
      focusRetry={focusAfterRetry.current}
      onRetry={() => {
        focusAfterRetry.current = true;
        retry();
      }}
    />
  );
  if (failure !== null) {
    return failed(failure);
  }
  if (session === null && props.bridge === undefined) {
    return <SurfaceState state="degraded" text="后台服务连接中断。重新连接后将恢复此界面。" />;
  }
  if (session === null || bridge === undefined) {
    return (
      <LoadingSurface
        ready={false}
        layout={props.surface.layout}
        delayFeedback
        compactFeedback={props.surface.slot === 'conversation-tab'}
        actionFeedback={
          props.surface.slot === 'composer-addon' && props.surface.composerPlacement === 'action'
        }
        focus={focusAfterRetry.current}
      >
        {null}
      </LoadingSurface>
    );
  }
  const src = pluginSurfaceUrl(previewOrigin, session.path, session.execution);
  const frozen = !connected;
  if (session.execution === 'embedded') {
    return (
      <LoadingSurface
        frozen={frozen}
        coversWorkbar={props.coversWorkbar}
        ready={ready}
        layout={props.surface.layout}
        delayFeedback
        compactFeedback={props.surface.slot === 'conversation-tab'}
        actionFeedback={
          props.surface.slot === 'composer-addon' && props.surface.composerPlacement === 'action'
        }
        focus={focusAfterRetry.current}
      >
        <PluginSurfaceEmbedded
          presented={props.presented !== false && visible && connected}
          location={platform.current.location}
          exportName={session.exportName}
          fallback={
            <SurfaceState
              state="failed"
              reason="open"
              text="插件界面地址无效。请返回插件页后重试。"
            />
          }
          instances={props.instances}
          loadModule={props.loadModule ?? defaultModuleLoader}
          onDismiss={props.onDismiss}
          onFailure={(error, stage) => {
            // 仅在本机事件中保留原始异常，供开发者工具取证，不写入产品文案或遥测。
            window.dispatchEvent(
              new CustomEvent('topos-surface-startup-failure', {
                detail: {
                  pluginId: props.surface.pluginId,
                  surfaceId: props.surface.id,
                  stage,
                  error,
                },
              }),
            );
            setFailure('resource');
          }}
          onReady={() => {
            embeddedReveal.current?.();
            embeddedReveal.current = afterFirstPaint(() => {
              embeddedReveal.current = undefined;
              setReadyState({ nonce: session.nonce, appearance: 'legacy' });
            });
          }}
          onReport={props.onReport}
          perform={(request, channel) =>
            runSurfaceRequest(activity, request.capability, () =>
              performRequest(
                bridge,
                props.surface,
                sessionToken ?? session.sessionToken,
                platform.current,
                request,
                channel,
              ),
            )
          }
          source={bridge}
          src={src}
          surface={props.surface}
          visible={visible && connected}
          inert={frozen}
        />
        {processGrants.dialog}
      </LoadingSurface>
    );
  }
  return src === null ? (
    failed('address')
  ) : (
    <LoadingSurface
      frozen={frozen}
      coversWorkbar={props.coversWorkbar}
      ready={ready}
      layout={props.surface.layout}
      delayFeedback
      compactFeedback={props.surface.slot === 'conversation-tab'}
      actionFeedback={
        props.surface.slot === 'composer-addon' && props.surface.composerPlacement === 'action'
      }
      focus={focusAfterRetry.current}
    >
      <iframe
        ref={frame}
        inert={frozen}
        className={styles.frame}
        data-plugin-surface={props.surface.id}
        sandbox="allow-scripts"
        src={src}
        title={props.surface.title}
        onLoad={() => {
          frameLoaded.current = true;
          if (
            appearanceCanReveal(
              document.documentElement,
              appearanceReady.current,
              revisionRequired.current ? latestAppearanceRevision.current : undefined,
              appearanceIntentRef.current,
            )
          ) {
            setReadyState({ nonce: session.nonce, appearance: appearanceReady.current });
          }
        }}
      />
      {processGrants.dialog}
    </LoadingSurface>
  );
}

function defaultModuleLoader(url: string): Promise<EmbeddedSurfaceModule> {
  return import(/* @vite-ignore */ url) as Promise<EmbeddedSurfaceModule>;
}
