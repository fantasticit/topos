import { useState } from 'react';
import { Input } from 'antd';
import { ChevronDown, ChevronUp, Folder, FolderOpen, Plus, Search } from 'lucide-react';

import { useDismiss } from './use-dismiss.js';
import styles from './composer-menu.module.css';

export function ComposerWorkspace(props: {
  workspaceId: string;
  workspaces: readonly { id: string; name: string }[];
  onSelect: (workspaceId: string) => void;
  onCreate?: (workspaceId: string) => void;
}) {
  const [open, setOpen] = useState(false);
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
      <button
        type="button"
        className={styles.pill}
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
      </button>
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
              <button
                key={workspace.id}
                type="button"
                className={styles.row}
                data-workspace-id={workspace.id}
                onClick={() => {
                  props.onSelect(workspace.id);
                  setOpen(false);
                }}
              >
                <Folder size={14} />
                <span className={styles.name}>{workspace.name}</span>
              </button>
            ))}
          </div>
          {props.onCreate === undefined ? null : (
            <div className={styles.actions}>
              <button
                type="button"
                className={styles.row}
                data-workspace-create="true"
                onClick={() => {
                  askAndCreate(props.onCreate);
                  setOpen(false);
                }}
              >
                <Plus size={14} />
                <span>新建工作空间</span>
              </button>
              <button
                type="button"
                className={styles.row}
                data-workspace-open-folder="true"
                onClick={() => {
                  askAndCreate(props.onCreate);
                  setOpen(false);
                }}
              >
                <FolderOpen size={14} />
                <span>打开本地文件夹</span>
              </button>
            </div>
          )}
        </div>
      ) : null}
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

function askAndCreate(create: ((workspaceId: string) => void) | undefined): void {
  const name = window.prompt('工作区');
  if (name !== null && name.trim() !== '') {
    create?.(name.trim());
  }
}
