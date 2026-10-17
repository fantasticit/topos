import { Button } from 'antd';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { parseSurfacePlatformRequest, type SurfaceReport } from '@topos/plugin-contract';

import type { PluginCatalogSurface } from '@/features/capabilities/data/index.js';
import { openExternalLink } from '@/platform/desktop/open-link.js';

import {
  performInputRequest,
  type InputRequestPlatformPort,
  type InputRequestSurfaceRequest,
} from './plugin-surface-input-request.js';
import { performCatalogRead } from './plugin-surface-catalog.js';
import styles from './plugin-surface-host.module.css';
import {
  bindSurfacePort,
  isChannelRequest,
  performChannelRequest,
  type SurfaceChannel,
} from './plugin-surface-port.js';
import { createSurfaceTopicBridge, type SurfaceTopicSource } from './plugin-surface-topics.js';
import { appearancePushTo, instancesPushTo, pushCurrentInstances } from './plugin-surface-push.js';
import {
  isHostingRequest,
  performHostingRequest,
  type SurfaceComposerPort,
  type SurfacePanelOpener,
} from './plugin-surface-hosting.js';
import { useSurfaceOwnRoutes, useSurfacePanelOpener } from './plugin-surface-panel-context.js';
import {
  performConversationRequest,
  performWorkspaceRequest,
  type WorkspaceSurfaceRequest,
} from './plugin-surface-requests.js';
import {
  performAppearanceRequest,
  useAppearancePush,
  type AppearancePlatformPort,
} from './plugin-surface-appearance.js';
import { SURFACE_LOAD_TIMEOUT_MS, type SurfaceFailureReason } from './plugin-surface-load.js';
import type { EmbeddedSurfaceModule } from './EmbeddedPluginSurface.js';
import type { SummonRef } from '@topos/core/protocol';
import { PluginSurfaceEmbedded } from './PluginSurfaceEmbedded.js';
import {
  pluginSurfaceUrl,
  surfaceSessionOf,
  type SurfaceSession,
} from './plugin-surface-session.js';

export type { AppearancePlatformPort };

interface PluginSurfaceHostProps {
  readonly active: boolean;
  readonly appearance?: AppearancePlatformPort | undefined;
  readonly assets?: readonly unknown[] | undefined;
  readonly bridge?: PluginSurfaceBridge | undefined;
  /** 输入框扩展：读草稿开头收件人、写本插件的提交附注（已按本插件绑好）。 */
  readonly composer?: SurfaceComposerPort | undefined;
  /** 面板：打开它时交的那份参数（`surface.panel` 读回）。 */
  readonly panelInput?: Readonly<Record<string, unknown>> | undefined;
  readonly conversation?: Readonly<{
    sessionId: string;
    title: string;
    pulse: number;
    phase?: string | undefined;
    /** 这段对话带着谁（召唤引用；平台概念，插件据它找召唤目录里那张卡）。 */
    summon?: Readonly<{ provider: string; id: string }> | undefined;
  }>;
  readonly conversations?:
    | readonly {
        readonly workspaceId: string;
        readonly sessionId: string;
        /** 会话的显示名（侧栏那一行）；界面经 `conversation.list` 只读到这三格。 */
        readonly title?: string | undefined;
      }[]
    | undefined;
  readonly keepAwake?: boolean | undefined;
  /** 测试注入口；生产使用原生动态 import，URL 由 Host 短期会话签发。 */
  readonly loadModule?: ((url: string) => Promise<EmbeddedSurfaceModule>) | undefined;
  readonly inputRequest?: InputRequestPlatformPort | undefined;
  /**
   * `transcript-card` 槽：交给界面的这一组实时卡实例（design §23.22）。连上时推一次，之后每次变化
   * 整组再推；只经这次会话的独占端口到达。
   */
  readonly instances?: readonly { readonly key: string; readonly payload: unknown }[] | undefined;
  readonly models?: readonly unknown[] | undefined;
  readonly navigation?:
    | {
        readonly targets: Readonly<Record<string, string>>;
        open(handle: string): void;
      }
    | undefined;
  readonly onCompose?: ((text: string) => void) | undefined;
  /**
   * 会话打不开、地址无效（`open`）或在统一加载时限内没有完成握手（`timeout`）时通知外层；
   * 外层可换成自己的失败态（检视分区即如此）。
   */
  readonly onFailure?: ((reason: SurfaceFailureReason) => void) | undefined;
  /**
   * 界面经 `surface.dismiss` 请求收起承载它的浮层（焦点在 iframe 内按 Esc）。不给即拒收；
   * 返回 `false` 表示此刻没有打开的浮层可收。只经这次会话的独占端口到达，会话一换旧端口即作废。
   */
  readonly onDismiss?: (() => boolean) | undefined;
  /** 接收界面经 `surface.report` 上报的摘要；不给即拒收。 */
  readonly onReport?: ((report: SurfaceReport) => void) | undefined;
  readonly onConversation?: ((workspaceId: string, sessionId: string) => void) | undefined;
  /** 插件界面请求创建一件新任务，可选带上召唤对象；平台决定真正的路由与会话落盘。 */
  readonly onCreateConversation?:
    ((summon: SummonRef | undefined, prompt: string) => void) | undefined;
  /**
   * `conversation.reveal`：把转录滚到**本界面所属插件**自己的那张键控卡；回 `false` 即转录里此刻
   * 没有那张卡。不给即拒收（design §23.22）。
   */
  readonly onReveal?: ((key: string) => boolean) | undefined;
  readonly onSaveKeepAwake?: ((enabled: boolean) => Promise<void>) | undefined;
  readonly onWorkspace?: ((workspaceId: string) => void) | undefined;
  readonly surface: PluginCatalogSurface;
  readonly summons?: readonly unknown[] | undefined;
  readonly workspace?: Readonly<{ id: string; name: string }> | undefined;
  readonly workspaces?: readonly Readonly<{ id: string; name: string }>[] | undefined;
}

type SurfacePlatform = Pick<
  PluginSurfaceHostProps,
  | 'composer'
  | 'panelInput'
  | 'assets'
  | 'appearance'
  | 'conversation'
  | 'conversations'
  | 'keepAwake'
  | 'inputRequest'
  | 'models'
  | 'navigation'
  | 'onCompose'
  | 'onConversation'
  | 'onCreateConversation'
  | 'onReveal'
  | 'onSaveKeepAwake'
  | 'onWorkspace'
  | 'summons'
  | 'workspace'
  | 'workspaces'
> & { readonly openPanel?: SurfacePanelOpener | undefined };

interface PluginSurfaceBridge extends SurfaceTopicSource {
  readonly previewOrigin?: string | undefined;
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
}

function performRequest(
  bridge: PluginSurfaceBridge,
  surface: PluginCatalogSurface,
  sessionToken: string,
  platform: SurfacePlatform,
  request: { readonly capability: string; readonly input: Record<string, unknown> },
  channel: SurfaceChannel,
): Promise<unknown> {
  const parsed = parseSurfacePlatformRequest(request.capability, request.input);
  if (parsed === null || surface.lifecycle !== 'runtime') {
    return Promise.reject(new Error('插件界面请求不符合平台能力契约。'));
  }
  if (isChannelRequest(parsed)) {
    return performChannelRequest(channel, parsed);
  }
  if (isHostingRequest(parsed)) {
    return performHostingRequest(surface.pluginId, platform, parsed);
  }
  if (parsed.capability.startsWith('workspace.')) {
    return performWorkspaceRequest(platform, parsed as WorkspaceSurfaceRequest);
  }
  if (parsed.capability === 'composer.insertText') {
    const text = parsed.input.text;
    if (platform.onCompose === undefined) {
      return Promise.reject(new Error('编写请求不可用。'));
    }
    platform.onCompose(text);
    return Promise.resolve({ accepted: true });
  }
  if (parsed.capability === 'catalog.read') {
    return performCatalogRead(
      bridge,
      parsed.input,
      (kind) => (platform as unknown as Record<string, readonly unknown[] | undefined>)[kind],
    );
  }
  if (parsed.capability === 'preference.read') {
    return Promise.resolve({ key: parsed.input.key, value: platform.keepAwake ?? false });
  }
  if (parsed.capability === 'preference.write') {
    return platform.onSaveKeepAwake === undefined
      ? Promise.reject(new Error('该偏好设置当前不可修改。'))
      : platform.onSaveKeepAwake(parsed.input.value).then(() => ({ accepted: true }));
  }
  if (parsed.capability === 'navigation.targets') {
    return Promise.resolve({ targets: platform.navigation?.targets ?? {} });
  }
  if (parsed.capability === 'navigation.open') {
    if (
      platform.navigation === undefined ||
      !Object.values(platform.navigation.targets).includes(parsed.input.handle)
    ) {
      return Promise.reject(new Error('目标位置不可用。'));
    }
    platform.navigation.open(parsed.input.handle);
    return Promise.resolve({ accepted: true });
  }
  if (parsed.capability.startsWith('conversation.')) {
    return performConversationRequest(bridge, platform, parsed, surface);
  }
  if (parsed.capability.startsWith('input-request.')) {
    return performInputRequest(
      surface,
      platform.inputRequest,
      parsed as InputRequestSurfaceRequest,
    );
  }
  if (parsed.capability.startsWith('appearance.')) {
    return performAppearanceRequest(
      platform.appearance,
      parsed as Parameters<typeof performAppearanceRequest>[1],
    );
  }
  if (parsed.capability === 'external.open') {
    return openExternalLink(window, parsed.input.url).then((accepted) => {
      if (!accepted) {
        throw new Error('系统浏览器当前不可用。');
      }
      return { accepted: true };
    });
  }
  if (parsed.capability !== 'control.call') {
    return Promise.reject(new Error('插件界面请求不符合平台能力契约。'));
  }
  return bridge.call('plugin.call', {
    pluginId: surface.pluginId,
    method: parsed.input.method,
    params: parsed.input.params,
    surfaceSession: sessionToken,
  });
}

export function PluginSurfaceHost(props: PluginSurfaceHostProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const report = useRef(props.onReport);
  report.current = props.onReport;
  const dismiss = useRef(props.onDismiss);
  dismiss.current = props.onDismiss;
  const platform = useRef<SurfacePlatform>({});
  const openPanel = useSurfacePanelOpener();
  const ownRoutes = useSurfaceOwnRoutes()?.(props.surface.pluginId);
  platform.current = {
    ...(props.navigation === undefined && ownRoutes !== undefined ? { navigation: ownRoutes } : {}),
    ...(openPanel === undefined ? {} : { openPanel }),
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
    ...(props.onConversation === undefined ? {} : { onConversation: props.onConversation }),
    onCreateConversation: props.onCreateConversation,
    ...(props.onReveal === undefined ? {} : { onReveal: props.onReveal }),
    ...(props.onSaveKeepAwake === undefined ? {} : { onSaveKeepAwake: props.onSaveKeepAwake }),
    ...(props.onWorkspace === undefined ? {} : { onWorkspace: props.onWorkspace }),
    ...(props.summons === undefined ? {} : { summons: props.summons }),
    ...(props.workspace === undefined ? {} : { workspace: props.workspace }),
    ...(props.workspaces === undefined ? {} : { workspaces: props.workspaces }),
  };
  const [session, setSession] = useState<SurfaceSession | null>(null);
  const [failure, setFailure] = useState<SurfaceFailureReason | null>(null);
  // 本次加载的统一时限计时器：握手成功即撤销（见 `SURFACE_LOAD_TIMEOUT_MS`）。
  const loadTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const instances = useRef(props.instances);
  instances.current = props.instances;
  const pushInstances = useRef<((value: NonNullable<typeof props.instances>) => void) | undefined>(
    undefined,
  );
  const pushAppearance = useAppearancePush(props.appearance);
  useEffect(() => {
    if (props.instances !== undefined) {
      pushInstances.current?.(props.instances);
    }
  }, [props.instances]);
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
    if (!props.active || props.bridge === undefined) {
      return;
    }
    const bridge = props.bridge;
    let disposed = false;
    // 从请求会话起算；先失败的（会话打不开）保留自己的原因，不被超时覆盖。
    const timer = setTimeout(() => {
      if (!disposed) {
        setFailure((previous) => previous ?? 'timeout');
      }
    }, SURFACE_LOAD_TIMEOUT_MS);
    loadTimer.current = timer;
    void bridge
      .call('plugin.surface.open', {
        pluginId: props.surface.pluginId,
        surfaceId: props.surface.id,
      })
      .then((value) => {
        const parsed = surfaceSessionOf(value);
        if (
          !disposed &&
          parsed !== null &&
          pluginSurfaceUrl(bridge.previewOrigin, parsed.path) !== null
        ) {
          setSession(parsed);
          return;
        }
        if (!disposed) {
          setFailure('open');
        }
      })
      .catch(() => {
        if (!disposed) {
          setFailure('open');
        }
      });
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [props.active, props.bridge, props.surface.id, props.surface.pluginId]);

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
    let disposePort: (() => void) | undefined;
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
        data.surfaceId !== props.surface.id ||
        data.generation !== session.generation
      ) {
        return;
      }
      window.removeEventListener('message', connect);
      clearTimeout(loadTimer.current);
      const channel = new MessageChannel();
      const bridge = props.bridge as PluginSurfaceBridge;
      const topics = createSurfaceTopicBridge({
        pluginId: props.surface.pluginId,
        topics: props.surface.topics,
        source: () => bridge,
        post: (push) => channel.port1.postMessage(push),
      });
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
          performRequest(
            bridge,
            props.surface,
            session.sessionToken,
            platform.current,
            request,
            channelOf(),
          ),
        () => topics.dispose(),
      );
      frame.current?.contentWindow?.postMessage(
        {
          kind: 'topos.surface.connected',
          protocol: { major: 1, minor: 2 },
          surfaceId: props.surface.id,
          generation: session.generation,
        },
        '*',
        [channel.port2],
      );
      pushInstances.current = instancesPushTo(channel.port1);
      pushAppearance.current = appearancePushTo(channel.port1);
      pushCurrentInstances(instances.current, pushInstances.current);
    };
    window.addEventListener('message', connect);
    return () => {
      window.removeEventListener('message', connect);
      pushInstances.current = undefined;
      pushAppearance.current = undefined;
      disposePort?.();
    };
  }, [props.bridge, props.surface, session, pushAppearance]);

  if (!props.active) {
    return null;
  }
  if (props.bridge === undefined) {
    return <SurfaceState state="degraded" text="后台服务连接中断。重新连接后将恢复此界面。" />;
  }
  if (failure !== null) {
    return <FailedState reason={failure} />;
  }
  if (session === null) {
    return <SurfaceState state="loading" text="正在载入插件界面…" />;
  }
  const src = pluginSurfaceUrl(props.bridge.previewOrigin, session.path, session.execution);
  if (session.execution === 'embedded') {
    const bridge = props.bridge;
    return (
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
        onFailure={() => setFailure('open')}
        onReady={() => clearTimeout(loadTimer.current)}
        onReport={props.onReport}
        perform={(request, channel) =>
          performRequest(
            bridge,
            props.surface,
            session.sessionToken,
            platform.current,
            request,
            channel,
          )
        }
        source={bridge}
        src={src}
        surface={props.surface}
      />
    );
  }
  return src === null ? (
    <SurfaceState state="failed" reason="open" text="插件界面地址无效。请返回插件页后重试。" />
  ) : (
    <iframe
      ref={frame}
      className={styles.frame}
      data-plugin-surface={props.surface.id}
      sandbox="allow-scripts"
      src={src}
      title={props.surface.title}
    />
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

function FailedState(props: { readonly reason: SurfaceFailureReason }) {
  return (
    <SurfaceState
      state="failed"
      reason={props.reason}
      text={
        props.reason === 'timeout'
          ? `插件界面未在 ${String(SURFACE_LOAD_TIMEOUT_MS / 1_000)} 秒内完成加载。请返回插件页检查状态后重试。`
          : '插件界面未能打开。请返回插件页检查状态后重试。'
      }
    />
  );
}

function SurfaceState(props: {
  readonly state: string;
  readonly reason?: SurfaceFailureReason | undefined;
  readonly text: string;
}) {
  return (
    <section
      aria-live="polite"
      className={styles.state}
      data-surface-state={props.state}
      data-surface-failure={props.reason}
      role={props.state === 'failed' ? 'alert' : 'status'}
    >
      <p>{props.text}</p>
    </section>
  );
}
