import { Button } from 'antd';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { SurfaceInstancesPush, SurfaceReport } from '@topos/plugin-contract';

import styles from './plugin-surface-host.module.css';
import { bindSurfacePort, type SurfaceChannel } from './plugin-surface-port.js';
import { pushSurfaceAppearance } from './plugin-surface-appearance-push.js';
import { appearanceCanReveal, appearanceReadySignal } from './plugin-surface-appearance-ready.js';
import type { AppearanceConfirmation } from './plugin-surface-appearance-ready.js';
import { createSurfaceTopicBridge, type SurfaceTopicBridge } from './plugin-surface-topics.js';
import { useSurfaceOwnRoutes, useSurfacePanelOpener } from './plugin-surface-panel-context.js';
import { SURFACE_LOAD_TIMEOUT_MS, type SurfaceFailureReason } from './plugin-surface-load.js';
import { PLUGIN_SURFACE_PROTOCOL } from '@topos/plugin-ui-api';
import { PluginSurfaceEmbedded } from './PluginSurfaceEmbedded.js';
import type { EmbeddedSurfaceModule } from './EmbeddedPluginSurface.js';
import { useProcessGrantPrompt } from './plugin-surface-process-grants.js';
import { performRequest } from './plugin-surface-request.js';
import { useFolderPickerWithError } from '@/shared/ui/FolderPickerProvider.js';
import type {
  PluginSurfaceBridge,
  PluginSurfaceHostProps,
  SurfacePlatform,
} from './plugin-surface-host-types.js';
import {
  pluginSurfaceUrl,
  surfaceSessionOf,
  type SurfaceSession,
} from './plugin-surface-session.js';
import { useDelayedSurfaceFeedback } from './use-delayed-surface-feedback.js';
import { runSurfaceRequest, useSurfaceActivity } from './plugin-surface-activity.js';

export type { AppearancePlatformPort } from './plugin-surface-appearance.js';

export function PluginSurfaceHost(props: PluginSurfaceHostProps) {
  const folderPicker = useFolderPickerWithError();
  const frame = useRef<HTMLIFrameElement>(null);
  const topicBridge = useRef<SurfaceTopicBridge | undefined>(undefined);
  const activity = useSurfaceActivity(props.active, props.visible !== false, topicBridge);
  const currentSurface = useRef(props.surface);
  currentSurface.current = props.surface;
  const processGrants = useProcessGrantPrompt(
    props.bridge,
    props.surface.pluginId,
    props.active && props.visible !== false,
  );
  const report = useRef(props.onReport);
  report.current = props.onReport;
  const dismiss = useRef(props.onDismiss);
  dismiss.current = props.onDismiss;
  const platform = useRef<SurfacePlatform>({});
  const openPanel = useSurfacePanelOpener();
  const ownRoutes = useSurfaceOwnRoutes()?.(props.surface.pluginId);
  platform.current = assembleSurfacePlatform(
    props,
    ownRoutes,
    openPanel,
    processGrants.authorize,
    folderPicker,
  );
  const [session, setSession] = useState<SurfaceSession | null>(null);
  const [failure, setFailure] = useState<SurfaceFailureReason | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [readyNonce, setReadyNonce] = useState<string | null>(null);
  const focusAfterRetry = useRef(false);
  const frameLoaded = useRef(false);
  const appearanceReady = useRef<AppearanceConfirmation>(null);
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

  useEffect(() => {
    setSession(null);
    setFailure(null);
    setReadyNonce(null);
    if (!props.active || props.bridge === undefined) {
      return;
    }
    const bridge = props.bridge;
    let disposed = false;
    void bridge
      .call('plugin.surface.open', {
        pluginId: props.surface.pluginId,
        surfaceId: props.surface.id,
      })
      .then((value) => {
        const parsed = surfaceSessionOf(value);
        if (disposed) {
          return;
        }
        if (
          parsed !== null &&
          pluginSurfaceUrl(bridge.previewOrigin, parsed.path, parsed.execution) !== null
        ) {
          setSession(parsed);
          return;
        }
        setFailure(parsed === null ? 'open' : 'address');
      })
      .catch(() => {
        if (!disposed) {
          setFailure('open');
        }
      });
    return () => {
      disposed = true;
    };
  }, [attempt, props.active, props.bridge, props.surface.id, props.surface.pluginId]);

  const loading =
    props.active &&
    props.bridge !== undefined &&
    props.visible !== false &&
    failure === null &&
    readyNonce === null;
  useEffect(() => {
    if (!loading) {
      return;
    }
    // 缓存页面隐藏期间暂停加载计时；重新显示后给仍未就绪的页面完整时限。
    const timer = setTimeout(() => {
      setFailure((previous) => previous ?? 'timeout');
    }, SURFACE_LOAD_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [attempt, loading, props.bridge, props.surface.id, props.surface.pluginId]);

  /*
   * 握手监听必须与 iframe 同一次提交挂上：被动 effect 由调度器另排一个宏任务执行，
   * iframe 一进 DOM 就开始加载，界面的 `topos.surface.connect` 可能赶在那个宏任务之前
   * 投递——那时没有监听，握手被静默丢弃，界面永远收不到端口。布局 effect 在提交内同步
   * 运行，iframe 可见即监听就位，不留这个窗口。
   */
  useLayoutEffect(() => {
    if (session === null || props.bridge === undefined) {
      return;
    }
    frameLoaded.current = false;
    appearanceReady.current = null;
    let disposePort: (() => void) | undefined;
    let stopAppearance: (() => void) | undefined;
    const connect = (event: MessageEvent) => {
      const data = event.data as {
        kind?: unknown;
        nonce?: unknown;
        protocol?: { major?: unknown; minor?: unknown };
        surfaceId?: unknown;
        generation?: unknown;
      } | null;
      if (
        event.source !== frame.current?.contentWindow ||
        data?.kind !== 'topos.surface.connect' ||
        data.nonce !== session.nonce ||
        data.protocol?.major !== 1 ||
        data.surfaceId !== currentSurface.current.id ||
        data.generation !== session.generation
      ) {
        return;
      }
      window.removeEventListener('message', connect);
      appearanceReady.current =
        typeof data.protocol?.minor === 'number' && data.protocol.minor >= 3 ? null : 'legacy';
      if (frameLoaded.current && appearanceReady.current === 'legacy') {
        setReadyNonce(session.nonce);
      }
      const channel = new MessageChannel();
      const bridge = props.bridge as PluginSurfaceBridge;
      const topics = createSurfaceTopicBridge({
        pluginId: currentSurface.current.pluginId,
        topics: () => currentSurface.current.topics,
        source: () => bridge,
        post: (push) => channel.port1.postMessage(push),
      });
      if (!activity.isVisible()) {
        topics.suspend();
      }
      topicBridge.current = topics;
      const channelOf = (): SurfaceChannel => ({
        topics,
        ...(report.current === undefined
          ? {}
          : { report: (summary: SurfaceReport) => report.current?.(summary) }),
        ...(dismiss.current === undefined ? {} : { dismiss: () => dismiss.current?.() === true }),
      });
      disposePort = bindSurfacePort(
        channel.port1,
        (request) =>
          runSurfaceRequest(activity, request.capability, () =>
            performRequest(
              bridge,
              currentSurface.current,
              session.sessionToken,
              platform.current,
              request,
              channelOf(),
            ),
          ),
        () => topics.dispose(),
        appearanceReadySignal(document.documentElement, (ready) => {
          appearanceReady.current = ready;
          if (frameLoaded.current) {
            setReadyNonce(session.nonce);
          }
        }),
      );
      frame.current?.contentWindow?.postMessage(
        {
          kind: 'topos.surface.connected',
          protocol: PLUGIN_SURFACE_PROTOCOL,
          surfaceId: currentSurface.current.id,
          generation: session.generation,
        },
        '*',
        [channel.port2],
      );
      stopAppearance = pushSurfaceAppearance(channel.port1, document.documentElement);
      pushInstances.current = (value) => {
        const push: SurfaceInstancesPush = { kind: 'topos.surface.instances', instances: value };
        channel.port1.postMessage(push);
      };
      if (instances.current !== undefined) {
        pushInstances.current(instances.current);
      }
    };
    window.addEventListener('message', connect);
    return () => {
      window.removeEventListener('message', connect);
      pushInstances.current = undefined;
      topicBridge.current = undefined;
      stopAppearance?.();
      disposePort?.();
    };
  }, [activity, props.bridge, props.surface.id, props.surface.pluginId, session]);

  if (!props.active) {
    return null;
  }
  if (props.bridge === undefined) {
    return <SurfaceState state="degraded" text="后台服务连接中断。重新连接后将恢复此界面。" />;
  }
  if (failure !== null) {
    return (
      <FailedState
        reason={failure}
        title={props.surface.title}
        focusRetry={focusAfterRetry.current}
        onRetry={() => {
          focusAfterRetry.current = true;
          setAttempt((previous) => previous + 1);
        }}
      />
    );
  }
  if (session === null) {
    return (
      <LoadingSurface
        ready={false}
        layout={props.surface.layout}
        delayFeedback={props.surface.slot === 'route'}
        focus={focusAfterRetry.current}
      >
        {null}
      </LoadingSurface>
    );
  }
  const ready = readyNonce === session.nonce;
  const src = pluginSurfaceUrl(props.bridge.previewOrigin, session.path, session.execution);
  if (session.execution === 'embedded') {
    const bridge = props.bridge;
    return (
      <LoadingSurface
        ready={ready}
        layout={props.surface.layout}
        delayFeedback={props.surface.slot === 'route'}
        focus={focusAfterRetry.current}
      >
        <PluginSurfaceEmbedded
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
          onFailure={() => setFailure('resource')}
          onReady={() => {
            setReadyNonce(session.nonce);
          }}
          onReport={props.onReport}
          perform={(request, channel) =>
            runSurfaceRequest(activity, request.capability, () =>
              performRequest(
                bridge,
                props.surface,
                session.sessionToken,
                platform.current,
                request,
                channel,
              ),
            )
          }
          source={bridge}
          src={src}
          surface={props.surface}
          visible={props.visible !== false}
        />
        {processGrants.dialog}
      </LoadingSurface>
    );
  }
  return src === null ? (
    <FailedState
      reason="address"
      title={props.surface.title}
      focusRetry={focusAfterRetry.current}
      onRetry={() => {
        focusAfterRetry.current = true;
        setAttempt((previous) => previous + 1);
      }}
    />
  ) : (
    <LoadingSurface
      ready={ready}
      layout={props.surface.layout}
      delayFeedback={props.surface.slot === 'route'}
      focus={focusAfterRetry.current}
    >
      <iframe
        ref={frame}
        className={styles.frame}
        data-plugin-surface={props.surface.id}
        sandbox="allow-scripts"
        src={src}
        title={props.surface.title}
        onLoad={() => {
          frameLoaded.current = true;
          if (appearanceCanReveal(document.documentElement, appearanceReady.current)) {
            setReadyNonce(session.nonce);
          }
        }}
      />
      {processGrants.dialog}
    </LoadingSurface>
  );
}

function assembleSurfacePlatform(
  props: PluginSurfaceHostProps,
  ownRoutes: SurfacePlatform['navigation'],
  openPanel: SurfacePlatform['openPanel'],
  onAuthorizeProcesses: NonNullable<SurfacePlatform['onAuthorizeProcesses']>,
  folderPicker: SurfacePlatform['onPickFolder'],
): SurfacePlatform {
  return {
    ...(props.navigation === undefined && ownRoutes !== undefined ? { navigation: ownRoutes } : {}),
    ...(openPanel === undefined ? {} : { openPanel }),
    onAuthorizeProcesses,
    ...(props.composer === undefined ? {} : { composer: props.composer }),
    ...(props.panelInput === undefined ? {} : { panelInput: props.panelInput }),
    ...(props.appearance === undefined ? {} : { appearance: props.appearance }),
    ...(props.assets === undefined ? {} : { assets: props.assets }),
    ...(props.conversation === undefined ? {} : { conversation: props.conversation }),
    ...(props.conversations === undefined ? {} : { conversations: props.conversations }),
    ...(props.keepAwake === undefined ? {} : { keepAwake: props.keepAwake }),
    ...(props.inputRequest === undefined ? {} : { inputRequest: props.inputRequest }),
    ...(props.models === undefined ? {} : { models: props.models }),
    ...(props.navigation === undefined ? {} : { navigation: props.navigation }),
    ...(props.onCompose === undefined ? {} : { onCompose: props.onCompose }),
    onPickFolder: props.onPickFolder ?? folderPicker,
    ...(props.onConversation === undefined ? {} : { onConversation: props.onConversation }),
    onCreateConversation: props.onCreateConversation,
    ...(props.onReveal === undefined ? {} : { onReveal: props.onReveal }),
    ...(props.onSaveKeepAwake === undefined ? {} : { onSaveKeepAwake: props.onSaveKeepAwake }),
    ...(props.onWorkspace === undefined ? {} : { onWorkspace: props.onWorkspace }),
    ...(props.summons === undefined ? {} : { summons: props.summons }),
    ...(props.workspace === undefined ? {} : { workspace: props.workspace }),
    ...(props.workspaces === undefined ? {} : { workspaces: props.workspaces }),
  };
}

function LoadingSurface(props: {
  readonly ready: boolean;
  readonly layout: string;
  readonly delayFeedback: boolean;
  readonly focus: boolean;
  readonly children: ReactNode;
}) {
  const container = useRef<HTMLDivElement>(null);
  const showSkeleton = useDelayedSurfaceFeedback(props.ready, props.delayFeedback);
  useEffect(() => {
    if (props.focus && !props.ready) {
      container.current?.focus();
    }
  }, [props.focus, props.ready]);
  return (
    <div
      ref={container}
      className={styles.surface}
      data-surface-layout={props.layout}
      data-surface-ready={props.ready}
      aria-busy={!props.ready}
      tabIndex={props.focus ? -1 : undefined}
    >
      {props.children}
      {showSkeleton ? <SurfaceSkeleton /> : null}
    </div>
  );
}

function SurfaceSkeleton() {
  return (
    <section className={styles.skeleton} data-surface-state="loading" role="status">
      <span>正在加载界面…</span>
      <i />
      <i />
      <i />
      <i />
    </section>
  );
}

function defaultModuleLoader(url: string): Promise<EmbeddedSurfaceModule> {
  return import(/* @vite-ignore */ url) as Promise<EmbeddedSurfaceModule>;
}

/**
 * 正停在一个插件页上、所属插件被停用（design §23.19 S-APP-26c）：原位说清楚，并给出真实存在的
 * 下一步。标题取 manifest 的界面标题，平台不认识它是哪一页。
 */
export function DisabledRouteState(props: {
  readonly title: string;
  readonly onOpenPlugins: () => void;
}) {
  return (
    <section
      aria-live="polite"
      className={styles.state}
      data-surface-state="disabled"
      role="status"
    >
      <div>
        <p>{`「${props.title}」所属插件已停用，此页面暂不可用。如需重新使用，请在「插件」页启用。`}</p>
        <Button className={styles.stateAction ?? ''} onClick={props.onOpenPlugins}>
          前往「插件」页
        </Button>
      </div>
    </section>
  );
}

function FailedState(props: {
  readonly reason: SurfaceFailureReason;
  readonly title: string;
  readonly focusRetry: boolean;
  readonly onRetry: () => void;
}) {
  return (
    <SurfaceState
      state="failed"
      reason={props.reason}
      text={failureText(props.reason, props.title)}
      action={
        <Button
          autoFocus={props.focusRetry}
          className={styles.stateAction ?? ''}
          onClick={props.onRetry}
        >
          重新加载
        </Button>
      }
    />
  );
}

function failureText(reason: SurfaceFailureReason, title: string): string {
  const next = '请重新加载；如仍失败，请打开「插件」页的「插件」页签检查相关插件状态。';
  if (reason === 'timeout') {
    return `「${title}」未在 ${String(SURFACE_LOAD_TIMEOUT_MS / 1_000)} 秒内完成加载。${next}`;
  }
  if (reason === 'resource') {
    return `「${title}」未能打开，插件界面在加载或启动时出错。${next}`;
  }
  if (reason === 'address') {
    return `「${title}」未能打开，界面加载地址不可用。${next}`;
  }
  return `「${title}」未能打开，未能取得打开界面所需的会话信息。${next}`;
}

function SurfaceState(props: {
  readonly state: string;
  readonly reason?: SurfaceFailureReason | undefined;
  readonly text: string;
  readonly action?: ReactNode | undefined;
}) {
  return (
    <section
      aria-live="polite"
      className={styles.state}
      data-surface-state={props.state}
      data-surface-failure={props.reason}
      role={props.state === 'failed' ? 'alert' : 'status'}
    >
      <div>
        <p>{props.text}</p>
        {props.action}
      </div>
    </section>
  );
}
