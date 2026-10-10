/**
 * 当前会话的归属插件 → 输入区处境（S-APP-13a/b/c）。打开会话即问宿主 `session.holder`（只回插件
 * 标识），插件目录、会话阶段或最近一次报错一变就重问——绑定可能刚写下归属，插件可能刚被停用。
 */
import { useEffect, useMemo, useState } from 'react';

import type { AppAction, AppState } from '@/app/composition/app-state.js';
import { refreshPluginCatalog } from '@/app/composition/host-commands.js';
import type { LiveAction, LiveState } from '@/app/composition/live-state.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { holderGateOf } from '@/features/conversation/model/composer/holder-gate.js';
import type { QueueRestoring } from '@/features/conversation/model/index.js';
import type { HolderNoticeActions } from '@/features/conversation/ui/composer/HolderNotice.js';

interface HolderBridge {
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
}

interface HolderCatalogRow {
  readonly id: string;
  readonly state: string;
  readonly capability?: { readonly title?: string | undefined } | undefined;
}

function pluginIdOf(value: unknown): string | null {
  const pluginId = (value as { pluginId?: unknown } | null)?.pluginId;
  return typeof pluginId === 'string' && pluginId !== '' ? pluginId : null;
}

export function useHolderGate(input: {
  readonly bridge: HolderBridge | undefined;
  readonly workspaceId: string;
  readonly sessionId: string | null;
  readonly catalog: readonly HolderCatalogRow[];
  readonly switches: readonly { readonly packageName: string; readonly enabled: boolean }[];
  /** 会话阶段与最近一次报错：任一变化都可能意味着归属刚写下或插件刚缺席。 */
  readonly pulse: string;
  readonly actions: HolderNoticeActions;
}) {
  const [answer, setAnswer] = useState<{ sessionId: string; pluginId: string | null }>();
  const { bridge, workspaceId, sessionId, catalog, switches, pulse } = input;
  useEffect(() => {
    if (bridge === undefined || sessionId === null) {
      return;
    }
    let live = true;
    void bridge
      .call('session.holder', { sessionId, ...(workspaceId === '' ? {} : { workspaceId }) })
      .then((value) => {
        if (live) {
          setAnswer({ sessionId, pluginId: pluginIdOf(value) });
        }
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [bridge, workspaceId, sessionId, catalog, switches, pulse]);
  const holder = answer?.sessionId === sessionId ? answer.pluginId : undefined;
  const gate = useMemo(() => holderGateOf(holder, catalog, switches), [holder, catalog, switches]);
  return {
    notice: gate.kind === 'open' ? undefined : { gate, actions: input.actions },
    holderId: holder ?? undefined,
  };
}

/** 组合根那一份装配：启停开关、阶段与报错作脉冲，三个动作接到路由、新建任务与重读目录。 */
export function useWorkspaceHolderGate(
  input: {
    readonly bridge: HostBridge | undefined;
    readonly state: Pick<AppState, 'workspaceId' | 'currentSessionId'>;
    readonly live: Pick<LiveState, 'pluginCatalog' | 'capabilities' | 'lastError'>;
    readonly current: { readonly phase?: string | undefined } | undefined;
    readonly dispatch: (action: AppAction) => void;
    readonly dispatchLive: (action: LiveAction) => void;
  },
  onNewTask: () => void,
) {
  const { bridge, dispatch, dispatchLive } = input;
  return useHolderGate({
    bridge,
    workspaceId: input.state.workspaceId,
    sessionId: input.state.currentSessionId,
    catalog: input.live.pluginCatalog,
    switches: input.live.capabilities,
    pulse: `${input.current?.phase ?? ''}:${input.live.lastError}`,
    actions: {
      onOpenPlugins: () => dispatch({ type: 'route', route: 'plugins' }),
      onNewTask,
      onRetry: () => {
        if (bridge !== undefined) {
          void refreshPluginCatalog(bridge, dispatchLive);
        }
      },
    },
  });
}

/** 排队条带上恢复空窗那一位（S-APP-14）。 */
export function withQueueRestoring<T extends object>(
  queue: T | undefined,
  restoring: QueueRestoring,
  sessionId: string | null,
): (T & { readonly restoring: boolean }) | undefined {
  return queue === undefined || sessionId === null
    ? undefined
    : { ...queue, restoring: restoring[sessionId] === true };
}
