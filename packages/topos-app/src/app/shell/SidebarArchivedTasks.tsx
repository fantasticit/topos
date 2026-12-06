import { Button } from '@topos/ui/controls.js';
import { useCallback, useEffect, useRef, useState } from 'react';

import type { ArchivedPort, ArchivedTaskPage, ArchivedTaskRow } from '@/features/archived/index.js';
import { ArchivedTaskRows } from '@/features/archived/ui/ArchivedTaskRows.js';
import type { ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import styles from '@/shared/ui/sidebar.module.css';

/**
 * 侧栏的「已归档」视图（U23）：列出全部工作区的已归档任务，行内「恢复任务」。
 *
 * 列表与设置页同一个端口、同一份行组件（`ArchivedTaskRows` 的 compact 档），恢复之后
 * 端口自己会招呼任务列表重拉（`createArchivedPort` 的 `onChanged`），这里只重取本列表。
 * 失败就地说出来并保留那一行：乐观移除会让用户以为恢复成功了。
 */
export function SidebarArchivedTasks(props: {
  readonly port: ArchivedPort;
  readonly workspaces: readonly ListedWorkspace[];
}) {
  const { port } = props;
  const [page, setPage] = useState<ArchivedTaskPage | undefined>(undefined);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const ticket = useRef(0);
  const load = useCallback(async () => {
    const mine = (ticket.current += 1);
    try {
      const next = await port.list();
      if (mine === ticket.current) {
        setPage(next);
        setError('');
      }
    } catch (cause: unknown) {
      if (mine === ticket.current) {
        setError(messageOf(cause));
      }
    }
  }, [port]);
  useEffect(() => {
    void load();
  }, [load]);
  const restore = (row: ArchivedTaskRow) => {
    setBusyId(row.sessionId);
    setError('');
    void port
      .unarchive({ sessionId: row.sessionId, workspaceId: row.workspaceId })
      .then(load)
      .catch((cause: unknown) => {
        setError(messageOf(cause));
      })
      .finally(() => {
        setBusyId(null);
      });
  };
  const tasks = page?.tasks ?? [];
  return (
    <section data-sidebar-archived="true" aria-busy={page === undefined}>
      <h2 className={styles.archivedHead}>已归档</h2>
      {error === '' ? null : (
        <p className={styles.searchEmpty} role="alert" data-sidebar-archived-error="true">
          {error}
          <Button type="text" size="small" onClick={() => void load()}>
            重试
          </Button>
        </p>
      )}
      {page !== undefined && tasks.length === 0 && error === '' ? (
        <div className={styles.searchEmpty} data-sidebar-archived-empty="true">
          没有已归档的任务。
        </div>
      ) : null}
      {tasks.length === 0 ? null : (
        <ArchivedTaskRows
          rows={tasks}
          grouped={false}
          compact
          busyId={busyId}
          nameOf={(workspaceId) =>
            props.workspaces.find((one) => one.id === workspaceId)?.name ?? workspaceId
          }
          onRestore={restore}
        />
      )}
    </section>
  );
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
