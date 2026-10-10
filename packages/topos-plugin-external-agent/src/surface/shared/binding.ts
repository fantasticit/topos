/** 固定执行的会话那两块（身份行、执行目录）共用：这条会话绑在哪位运行时、哪个目录上。 */
import { useEffect, useMemo, useState } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { createExternalAgentPort } from '../data/port.js';
import type { ExternalBinding } from '../model/types.js';
import { useConversation, useWorkspaceId } from './hooks.js';

export interface BoundIdentity {
  readonly binding: ExternalBinding | null;
  /** 档案上给人看的名字；档案表里没有就缺席，绝不退回标识。 */
  readonly runtime?: string | undefined;
  readonly active: boolean;
}

const IN_FLIGHT = new Set(['running', 'queued', 'needs-input']);

export function useBoundIdentity(client: PluginSurfaceClient): BoundIdentity {
  const conversation = useConversation(client);
  const workspaceId = useWorkspaceId(client);
  const port = useMemo(
    () => (workspaceId === undefined ? undefined : createExternalAgentPort(client, workspaceId)),
    [client, workspaceId],
  );
  const [binding, setBinding] = useState<ExternalBinding | null>(null);
  const [runtime, setRuntime] = useState<string>();
  const sessionId = conversation?.sessionId;
  useEffect(() => {
    if (port === undefined || sessionId === undefined) {
      return;
    }
    let live = true;
    void port
      .binding(sessionId)
      .then(async (next) => {
        if (!live) {
          return;
        }
        setBinding(next);
        const catalog = next === null ? undefined : await port.list();
        const name = catalog?.profiles.find((profile) => profile.id === next?.agent)?.name;
        if (live) {
          setRuntime(name);
        }
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [port, sessionId]);
  return { binding, runtime, active: IN_FLIGHT.has(conversation?.phase ?? '') };
}
