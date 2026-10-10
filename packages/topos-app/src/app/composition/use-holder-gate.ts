/**
 * 当前会话的归属插件 → 输入区处境（S-APP-13a/b/c）。打开会话即问宿主 `session.holder`（只回插件
 * 标识），插件目录、会话阶段或最近一次报错一变就重问——绑定可能刚写下归属，插件可能刚被停用。
 */
import { useEffect, useMemo, useState } from 'react';

import { holderGateOf } from '@/features/conversation/model/composer/holder-gate.js';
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
  return gate.kind === 'open' ? undefined : { gate, actions: input.actions };
}
