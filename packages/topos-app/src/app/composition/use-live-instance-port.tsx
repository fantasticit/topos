/**
 * 实时卡实例的端口（design §23.22）：转录里的一组实例交给 owner 自己的 `transcript-card` 槽界面画。
 *
 * **只按 (owner, 界面) 找界面**：一组实例只会交给它的 owner 声明的那个界面，别家插件哪怕声明了同名
 * 界面也拿不到这一组的载荷（`groupInstances` 已按 owner 分组，这里再按 owner 取界面）。
 */
import { useMemo } from 'react';

import { PluginSurfaceHost, type AppearancePlatformPort } from '@/app/routing/PluginSurfaceHost.js';
import type { PluginCatalogSurface } from '@/features/capabilities/data/index.js';
import {
  revealPluginCard,
  type LiveInstancePort,
  type LiveInstanceSurfaceState,
} from '@/features/conversation/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { useStableArray } from '@/shared/lib/use-stable-array.js';

const LIVE_STATES = new Set(['active', 'degraded']);
const NO_SUMMONS: readonly unknown[] = [];

type InstanceBridge = Pick<HostBridge, 'call' | 'openPluginTopic' | 'previewOrigin'>;

export function liveInstanceStateOf(
  surfaces: readonly PluginCatalogSurface[],
  owner: string,
  surface: string,
): LiveInstanceSurfaceState {
  const found = surfaces.find(
    (one) => one.pluginId === owner && one.id === surface && one.slot === 'transcript-card',
  );
  if (found === undefined) {
    // owner 还声明着别的界面却没有这一块：界面已撤下，旧实例不画；owner 不在目录才退回通用卡。
    return surfaces.some((one) => one.pluginId === owner)
      ? { kind: 'retired' }
      : { kind: 'missing' };
  }
  return LIVE_STATES.has(found.pluginState)
    ? { kind: 'available', title: found.title }
    : { kind: 'disabled', title: found.title };
}

type ConversationInput = NonNullable<Parameters<typeof PluginSurfaceHost>[0]['conversation']>;

export function useLiveInstancePortOf(input: {
  readonly bridge: InstanceBridge | undefined;
  readonly surfaces: readonly PluginCatalogSurface[] | undefined;
  readonly appearance?: AppearancePlatformPort | undefined;
  readonly summons?: readonly unknown[] | undefined;
  readonly conversation: ConversationInput;
  readonly onManagePlugins?: (() => void) | undefined;
}): LiveInstancePort | undefined {
  const { bridge, surfaces, onManagePlugins, appearance } = input;
  // 入参每次渲染都现造：按内容钉住身份，免得端口每帧都换、每一组界面都跟着重渲。
  const summons = useStableArray(input.summons ?? NO_SUMMONS);
  const conversationKey = JSON.stringify(input.conversation);
  const conversation = useMemo(
    () => JSON.parse(conversationKey) as ConversationInput,
    [conversationKey],
  );
  return useMemo(() => {
    if (bridge === undefined || surfaces === undefined) {
      return undefined;
    }
    return {
      identity: conversation.sessionId,
      stateOf: (owner, surface) => liveInstanceStateOf(surfaces, owner, surface),
      render(render) {
        const surface = surfaces.find(
          (one) =>
            one.pluginId === render.owner &&
            one.id === render.surface &&
            one.slot === 'transcript-card',
        );
        return surface === undefined ? null : (
          <PluginSurfaceHost
            key={render.generation}
            active
            bridge={bridge}
            conversation={conversation}
            {...(appearance === undefined ? {} : { appearance })}
            summons={summons}
            onReveal={(key) => revealPluginCard(render.owner, key)}
            instances={render.instances}
            onReport={render.onReport}
            onFailure={render.onFailure}
            surface={surface}
          />
        );
      },
      ...(onManagePlugins === undefined ? {} : { onManagePlugins }),
    };
  }, [bridge, surfaces, onManagePlugins, appearance, summons, conversation]);
}
