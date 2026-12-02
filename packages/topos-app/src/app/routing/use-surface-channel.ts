import { flushSync } from 'react-dom';
import { useLayoutEffect, useRef, type MutableRefObject, type RefObject } from 'react';
import type { SurfaceInstancesPush, SurfaceReport } from '@topos/plugin-contract';
import { PLUGIN_SURFACE_PROTOCOL } from '@topos/plugin-ui-api';

import { bindSurfacePort, type SurfaceChannel } from './plugin-surface-port.js';
import { pushSurfaceAppearance } from './plugin-surface-appearance-push.js';
import { appearanceReadySignal } from './plugin-surface-appearance-ready.js';
import type { AppearanceConfirmation } from './plugin-surface-appearance-ready.js';
import { createSurfaceTopicBridge, type SurfaceTopicBridge } from './plugin-surface-topics.js';
import { runSurfaceRequest, type SurfaceActivity } from './plugin-surface-activity.js';
import { performRequest } from './plugin-surface-request.js';
import type {
  PluginSurfaceBridge,
  PluginSurfaceHostProps,
  SurfacePlatform,
} from './plugin-surface-host-types.js';
import type { SurfaceSession } from './plugin-surface-session.js';
import type { SurfaceAppearanceIntent } from './surface-appearance-intent.js';

export type SurfaceReadyState = {
  nonce: string;
  appearance: AppearanceConfirmation;
} | null;

/** 隔离界面揭示前的几格握手进度；换一次会话全部归零。 */
export interface SurfaceRevealRefs {
  readonly frameLoaded: MutableRefObject<boolean>;
  readonly appearanceReady: MutableRefObject<AppearanceConfirmation>;
  readonly latestAppearanceRevision: MutableRefObject<number>;
  readonly revisionRequired: MutableRefObject<boolean>;
  readonly revealed: MutableRefObject<boolean>;
}

type ChannelInput = {
  readonly frame: RefObject<HTMLIFrameElement | null>;
  readonly session: SurfaceSession | null;
  readonly bridge: PluginSurfaceBridge | undefined;
  readonly surface: PluginSurfaceHostProps['surface'];
  readonly currentSurface: MutableRefObject<PluginSurfaceHostProps['surface']>;
  readonly activity: SurfaceActivity;
  readonly sessionToken: (() => Promise<string>) | undefined;
  readonly topicBridge: MutableRefObject<SurfaceTopicBridge | undefined>;
  readonly report: MutableRefObject<PluginSurfaceHostProps['onReport']>;
  readonly dismiss: MutableRefObject<PluginSurfaceHostProps['onDismiss']>;
  readonly platform: MutableRefObject<SurfacePlatform>;
  readonly appearanceIntent: MutableRefObject<SurfaceAppearanceIntent | null>;
  readonly reveal: SurfaceRevealRefs;
  readonly setReadyState: (value: SurfaceReadyState) => void;
  readonly instances: MutableRefObject<PluginSurfaceHostProps['instances']>;
  readonly pushInstances: MutableRefObject<
    ((value: NonNullable<PluginSurfaceHostProps['instances']>) => void) | undefined
  >;
};

/**
 * 隔离界面的握手与独占端口：收到本次会话的 `topos.surface.connect` 后交出端口，把平台请求、
 * 主题订阅、外观推送与实时卡实例都接到这一条端口上。
 *
 * 握手监听必须与 iframe 同一次提交挂上：被动 effect 由调度器另排一个宏任务执行，
 * iframe 一进 DOM 就开始加载，界面的 `topos.surface.connect` 可能赶在那个宏任务之前
 * 投递——那时没有监听，握手被静默丢弃，界面永远收不到端口。布局 effect 在提交内同步
 * 运行，iframe 可见即监听就位，不留这个窗口。
 */
export function useSurfaceChannel(input: ChannelInput): void {
  const latest = useRef(input);
  latest.current = input;
  const { session, activity, sessionToken, bridge } = input;
  useLayoutEffect(() => {
    if (session === null || bridge === undefined) {
      return;
    }
    return listenForHandshake(latest.current, session, bridge);
  }, [activity, bridge, input.surface.id, input.surface.pluginId, session, sessionToken]);
}

function listenForHandshake(
  input: ChannelInput,
  session: SurfaceSession,
  bridge: PluginSurfaceBridge,
): () => void {
  const { reveal } = input;
  reveal.frameLoaded.current = false;
  reveal.appearanceReady.current = null;
  reveal.latestAppearanceRevision.current = 0;
  reveal.revisionRequired.current = false;
  reveal.revealed.current = false;
  let release: (() => void) | undefined;
  const connect = (event: MessageEvent) => {
    const data = event.data as HandshakeData | null;
    if (!isHandshake(event, data, input, session)) {
      return;
    }
    window.removeEventListener('message', connect);
    reveal.appearanceReady.current =
      typeof data.protocol?.minor === 'number' && data.protocol.minor >= 3 ? null : 'legacy';
    reveal.revisionRequired.current =
      typeof data.protocol?.minor === 'number' && data.protocol.minor >= 4;
    if (reveal.frameLoaded.current && reveal.appearanceReady.current === 'legacy') {
      input.setReadyState({ nonce: session.nonce, appearance: 'legacy' });
    }
    release = openSurfacePort(input, session, bridge);
  };
  window.addEventListener('message', connect);
  return () => {
    window.removeEventListener('message', connect);
    input.pushInstances.current = undefined;
    input.topicBridge.current = undefined;
    release?.();
  };
}

interface HandshakeData {
  kind?: unknown;
  nonce?: unknown;
  protocol?: { major?: unknown; minor?: unknown };
  surfaceId?: unknown;
  generation?: unknown;
}

function isHandshake(
  event: MessageEvent,
  data: HandshakeData | null,
  input: ChannelInput,
  session: SurfaceSession,
): data is HandshakeData {
  return (
    event.source === input.frame.current?.contentWindow &&
    data?.kind === 'topos.surface.connect' &&
    data.nonce === session.nonce &&
    data.protocol?.major === 1 &&
    data.surfaceId === input.currentSurface.current.id &&
    data.generation === session.generation
  );
}

function openSurfacePort(
  input: ChannelInput,
  session: SurfaceSession,
  bridge: PluginSurfaceBridge,
): () => void {
  const { frame, currentSurface, topicBridge, report, dismiss, platform, reveal, activity } = input;
  const channel = new MessageChannel();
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
  const disposePort = bindSurfacePort(
    channel.port1,
    (request) =>
      runSurfaceRequest(activity, request.capability, () =>
        performRequest(
          bridge,
          currentSurface.current,
          input.sessionToken ?? session.sessionToken,
          platform.current,
          request,
          channelOf(),
        ),
      ),
    () => topics.dispose(),
    appearanceReadySignal(
      document.documentElement,
      (ready) => {
        reveal.appearanceReady.current = ready;
        if (reveal.frameLoaded.current) {
          input.setReadyState({ nonce: session.nonce, appearance: ready });
        }
      },
      () => (reveal.revisionRequired.current ? reveal.latestAppearanceRevision.current : undefined),
      () => input.appearanceIntent.current,
    ),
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
  const stopAppearance = pushSurfaceAppearance(
    channel.port1,
    document.documentElement,
    (revision) => {
      reveal.latestAppearanceRevision.current = revision;
      const confirmed = reveal.appearanceReady.current;
      if (!reveal.revealed.current && confirmed && confirmed !== 'legacy') {
        flushSync(() => input.setReadyState(null));
      }
    },
    () => frame.current?.parentElement,
  );
  const stopLocation = platform.current.location?.subscribe(() => {
    channel.port1.postMessage({
      kind: 'topos.surface.location',
      value: platform.current.location?.read() ?? null,
    });
  });
  input.pushInstances.current = (value) => {
    const push: SurfaceInstancesPush = { kind: 'topos.surface.instances', instances: value };
    channel.port1.postMessage(push);
  };
  if (input.instances.current !== undefined) {
    input.pushInstances.current(input.instances.current);
  }
  return () => {
    stopLocation?.();
    stopAppearance();
    disposePort();
  };
}
