import { useEffect } from 'react';
import { useTaskManagement } from './task-management-context.js';
import { useTaskRequest } from './task-session-context.js';
import { historyRowForAnchor, type HistoryRead } from '../../model/history-actions.js';
export function useHistoryReveal(navigate: ((id: string) => void) | undefined) {
  const management = useTaskManagement();
  const { call, session, active } = useTaskRequest();
  const pending = management?.pendingReveal;
  const finish = management?.setPendingReveal;
  const report = management?.setRevealNotice;
  const rows = session?.rows;
  const workspaceId = session?.ref.workspaceId;
  const sessionId = session?.ref.sessionId;
  useEffect(() => {
    let current = true;
    if (
      pending &&
      workspaceId === pending.ref.workspaceId &&
      sessionId === pending.ref.sessionId &&
      rows?.length &&
      navigate
    ) {
      void call('task.history.read', { workspaceId, sessionId })
        .then((raw) => {
          if (!current || !active()) {
            return;
          }
          const row = historyRowForAnchor(rows, raw as HistoryRead, pending.anchor);
          if (row) {
            navigate(row);
            finish?.(undefined);
            report?.('');
          } else {
            finish?.(undefined);
            report?.('命中位置已变化，请重新搜索。');
          }
        })
        .catch(() => {
          if (current) {
            report?.('未能定位命中位置，请重新搜索。');
            finish?.(undefined);
          }
        });
    }
    return () => {
      current = false;
    };
  }, [call, active, pending, finish, report, workspaceId, sessionId, rows, navigate]);
}
