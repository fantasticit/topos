import { useState } from 'react';
import { ActionButton, CollectionShell } from '@topos/ui/v6.js';
import { FolderOpen, Plus } from '@phosphor-icons/react';
import type { ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import { CreateWorkspaceModal } from './CreateWorkspaceModal.js';
import styles from './workspace-center.module.css';

export function WorkspaceCenter({
  runtime,
}: {
  runtime: {
    connected: boolean;
    workspaceId: string;
    workspaces: readonly ListedWorkspace[];
    select(id: string): Promise<void>;
    refresh(): Promise<unknown>;
    create(workspaceId: string, root?: string): Promise<void>;
  };
}) {
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [selecting, setSelecting] = useState('');
  const entries = runtime.workspaces.filter((one) =>
    one.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
  );
  const select = async (id: string) => {
    setError('');
    setSelecting(id);
    try {
      await runtime.select(id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSelecting('');
    }
  };
  const status = () => {
    if (!runtime.connected) {
      return 'error' as const;
    }
    if (runtime.workspaces.length === 0) {
      return 'empty' as const;
    }
    return entries.length === 0 ? ('no-results' as const) : ('ready' as const);
  };
  return (
    <div className={styles.center}>
      <CollectionShell
        title="本机工作区"
        description="资料、任务和结果按工作区保持独立。"
        query={query}
        onQuery={setQuery}
        status={status()}
        layout="rows"
        actions={
          <ActionButton
            emphasis="primary"
            icon={<Plus />}
            disabled={!runtime.connected}
            onClick={() => setCreating(true)}
          >
            新建工作区
          </ActionButton>
        }
        empty={{
          title: '尚未创建工作区',
          description: '选择本地资料目录，开始第一项任务。',
          action: <ActionButton onClick={() => setCreating(true)}>新建工作区</ActionButton>,
        }}
        error={{
          message: '后台服务尚未连接。请恢复连接后重试。',
          retry: () => {
            void runtime.refresh();
          },
        }}
      >
        {entries.map((entry) => (
          <article key={entry.id} className={styles.workspace}>
            <h2>
              <FolderOpen />
              {entry.name}
            </h2>
            <p>{entry.id === runtime.workspaceId ? '当前工作区' : '独立的任务与本地资料'}</p>
            <ActionButton loading={selecting === entry.id} onClick={() => void select(entry.id)}>
              进入工作区
            </ActionButton>
          </article>
        ))}
      </CollectionShell>
      {error ? (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      ) : null}
      <CreateWorkspaceModal
        open={creating}
        onClose={() => setCreating(false)}
        onConfirm={runtime.create}
      />
    </div>
  );
}
