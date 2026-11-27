import { useEffect, useState } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import type { BindingSession } from '../ui/AutomationExecutionFields.js';

function sessionsOf(value: unknown): BindingSession[] {
  const rows = (value as { conversations?: unknown } | null)?.conversations;
  if (!Array.isArray(rows)) {
    throw new Error('任务目录不可用');
  }
  return rows.filter(
    (row): row is BindingSession =>
      typeof row?.workspaceId === 'string' &&
      typeof row?.sessionId === 'string' &&
      (row.title === undefined || typeof row.title === 'string'),
  );
}
export function useBindingSessions(client: PluginSurfaceClient) {
  const [sessions, setSessions] = useState<readonly BindingSession[]>();
  useEffect(() => {
    let active = true;
    void client
      .call('conversation.list')
      .then((value) => {
        if (active) {
          setSessions(sessionsOf(value));
        }
      })
      .catch(() => {
        if (active) {
          setSessions(undefined);
        }
      });
    return () => {
      active = false;
    };
  }, [client]);
  return sessions;
}
