import { useState } from 'react';
import { Button, Input } from 'antd';
import { ChevronDown, ChevronUp, Folder, FolderOpen, Plus, Search } from 'lucide-react';

import { CreateWorkspaceModal } from './CreateWorkspaceModal.js';
import { pickFolderPath } from './pick-folder.js';
import { useDismiss } from './use-dismiss.js';
import { workspaceIdFromPath } from './workspace-id.js';
import styles from './composer-menu.module.css';

export function ComposerWorkspace(props: {
  workspaceId: string;
  workspaces: readonly { id: string; name: string }[];
  onSelect: (workspaceId: string) => void;
  onCreate?: (workspaceId: string, root?: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState('');
  const root = useDismiss(open, () => {
    setOpen(false);
  });
  const current =
    props.workspaces.find((item) => item.id === props.workspaceId) ??
    (props.workspaceId === '' ? undefined : { id: props.workspaceId, name: props.workspaceId });
  const visible = matchingWorkspaces(props.workspaces, query, current);
  const Chevron = open ? ChevronUp : ChevronDown;
  return (
    <div className={styles.wrap} ref={root}>
      <Button
        type="text"
        className={styles.pill ?? ''}
        data-workspace-pick="true"
        data-workspace-id={props.workspaceId}
        aria-expanded={open}
        onClick={() => {
          setOpen((value) => !value);
          setQuery('');
        }}
      >
        <Folder size={14} />
        <span className={styles.label}>{current?.name ?? ''}</span>
        <Chevron size={14} />
      </Button>
      {open ? (
        <div className={styles.panel} data-workspace-menu="true">
          <Input
            className={styles.search ?? ''}
            prefix={<Search size={14} />}
            value={query}
            data-workspace-search="true"
            onChange={(event) => {
              setQuery(event.currentTarget.value);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
              }
            }}
          />
          <div className={styles.list}>
            {visible.map((workspace) => (
              <Button
                key={workspace.id}
                type="text"
                block
                className={styles.row ?? ''}
                data-workspace-id={workspace.id}
                onClick={() => {
                  props.onSelect(workspace.id);
                  setOpen(false);
                }}
              >
                <Folder size={14} />
                <span className={styles.name}>{workspace.name}</span>
              </Button>
            ))}
          </div>
          {props.onCreate === undefined ? null : (
            <div className={styles.actions}>
              <Button
                type="text"
                block
                className={styles.row ?? ''}
                data-workspace-create="true"
                onClick={() => {
                  setOpen(false);
                  setCreating(true);
                }}
              >
                <Plus size={14} />
                <span>新建工作区</span>
              </Button>
              <Button
                type="text"
                block
                className={styles.row ?? ''}
                data-workspace-open-folder="true"
                onClick={() => {
                  setOpen(false);
                  void openPickedFolder(props.onCreate);
                }}
              >
                <FolderOpen size={14} />
                <span>打开本地文件夹</span>
              </Button>
            </div>
          )}
        </div>
      ) : null}
      {props.onCreate === undefined ? null : (
        <CreateWorkspaceModal
          open={creating}
          onClose={() => {
            setCreating(false);
          }}
          onConfirm={props.onCreate}
        />
      )}
    </div>
  );
}

function matchingWorkspaces(
  workspaces: readonly { id: string; name: string }[],
  query: string,
  current: { id: string; name: string } | undefined,
): readonly { id: string; name: string }[] {
  const rows =
    current === undefined || workspaces.some((item) => item.id === current.id)
      ? workspaces
      : [current, ...workspaces];
  const needle = query.trim().toLowerCase();
  if (needle === '') {
    return rows;
  }
  return rows.filter((item) => `${item.id} ${item.name}`.toLowerCase().includes(needle));
}

async function openPickedFolder(
  create: ((workspaceId: string, root?: string) => void) | undefined,
): Promise<void> {
  const path = await pickFolderPath(window);
  const workspaceId = path === undefined ? undefined : workspaceIdFromPath(path);
  if (workspaceId !== undefined) {
    /*
     * **整条路径一起交**：id 是目录名（core 的 `assertSafePathSegment` 只收单段），
     * 而落点是这条路径本身。只交 id 的话宿主拿不到根，一路退回 `~/topos/<id>`——
     * 用户挑了 D 盘一个文件夹，产物却写进 `C:\Users\<他>\topos\<id>`。
     */
    create?.(workspaceId, path);
  }
}
