/** 几块会话内界面共用的取数钩子：当前会话（轮询平台脉冲）与当前工作区。 */
import { useEffect, useState } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { conversationOf, type SurfaceConversation } from './platform.js';

/** 轮询当前会话的间隔：与平台其余会话内界面同一档（一次本地调用，不出进程）。 */
const PULSE_INTERVAL_MS = 750;

/** 当前会话：`undefined` 是还没问到，`null` 是平台答「没有会话」（新任务的输入框）。 */
export function useConversation(
  client: Pick<PluginSurfaceClient, 'call'>,
): SurfaceConversation | null | undefined {
  const [conversation, setConversation] = useState<SurfaceConversation | null>();
  useEffect(() => {
    let live = true;
    const read = () => {
      void client
        .call('conversation.current')
        .then(
          (value) => conversationOf(value) ?? null,
          () => null,
        )
        .then((next) => {
          // 没有会话也要落下来，不留着上一条会话。
          if (live) {
            setConversation((previous) =>
              JSON.stringify(previous) === JSON.stringify(next) ? previous : next,
            );
          }
        });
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
