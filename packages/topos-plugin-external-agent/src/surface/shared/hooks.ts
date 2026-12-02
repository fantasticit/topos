/** 几块会话内界面共用的取数钩子：当前会话（轮询平台脉冲）与当前工作区。 */
import { useEffect, useState } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { conversationOf, type SurfaceConversation } from './platform.js';

/** 轮询当前会话的间隔：与平台其余会话内界面同一档（一次本地调用，不出进程）。 */
const PULSE_INTERVAL_MS = 750;

export function useConversation(
  client: Pick<PluginSurfaceClient, 'call'>,
): SurfaceConversation | undefined {
  const [conversation, setConversation] = useState<SurfaceConversation | undefined>(undefined);
  useEffect(() => {
    let live = true;
    const read = () => {
      void client
        .call('conversation.current')
        .then((value) => {
          const next = conversationOf(value);
          if (live) {
            setConversation((previous) =>
              JSON.stringify(previous) === JSON.stringify(next) ? previous : next,
            );
          }
        })
        .catch(() => undefined);
    };
    read();
    const timer = window.setInterval(read, PULSE_INTERVAL_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [client]);
  return conversation;
}

export function useWorkspaceId(
  client: Pick<PluginSurfaceClient, 'call'>,
  pulse = 0,
): string | undefined {
  const [workspaceId, setWorkspaceId] = useState<string>();
  useEffect(() => {
    let live = true;
    void client
      .call('workspace.current')
      .then((value) => {
        const id = (value as { workspace?: { id?: unknown } } | null)?.workspace?.id;
        if (live && typeof id === 'string') {
          setWorkspaceId(id);
        }
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [client, pulse]);
  return workspaceId;
}

/** 打开本插件自己的详情面板；打不开就算了（平台此刻不在会话页）。 */
export function openTaskDetails(
  client: Pick<PluginSurfaceClient, 'call'>,
  surface: string,
  input: Readonly<Record<string, unknown>>,
): void {
  void client.call('surface.openPanel', { surface, input }).catch(() => undefined);
}
