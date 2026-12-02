import local from './composer-workspace.module.css';
import { Button, Input } from '@topos/ui/controls.js';
import {
  ChevronDown as CaretDown,
  ChevronUp as CaretUp,
  Folder,
  FolderOpen,
  Search as MagnifyingGlass,
  Plus,
} from '@topos/ui/icons.js';
import { useState } from 'react';

import { CreateWorkspaceModal } from '@/features/workspaces/index.js';
import { workspaceIdFromPath } from '@/features/workspaces/model/index.js';
import { pickFolderPath } from '@/platform/desktop/pick-folder.js';
import { useFolderPicker } from '@/shared/ui/FolderPickerProvider.js';
import { useDismiss } from '@/shared/lib/use-dismiss.js';
import { DocumentOverlay } from '@topos/ui/shared/ui/DocumentOverlay.js';
import styles from '@/shared/ui/composer-menu.module.css';

export function ComposerWorkspace(props: {
  workspaceId: string;
  workspaces: readonly { id: string; name: string }[];
  onSelect: (workspaceId: string) => void;
  onCreate?: ((workspaceId: string, root?: string) => void) | undefined;
  /**
   * 在系统文件管理器里打开这个工作区的文件夹。**不给即不显示入口。**
   *
   * 与下面那条「打开本地文件夹」不是一回事，两者容易混：那一条是**挑一个目录来
   * 新建工作区**，这一枚是**去看一个已有工作区的目录**。
   */
  onReveal?: ((workspaceId: string) => void) | undefined;
}) {
  // 同 `CreateWorkspaceModal`：挑目录由装配点交下来，没有 provider 时退回原生那一条。
  const provided = useFolderPicker();
  const pickFolder = provided ?? (() => pickFolderPath(window));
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
  const Chevron = open ? CaretUp : CaretDown;
  return (
    <div className={styles.wrap} ref={root}>
      <Button
        type="text"
        className={local.trigger ?? ''}
        data-workspace-pick="true"
        title={`工作区：${current?.name ?? ''}`}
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
      <DocumentOverlay anchor={root} open={open}>
        <div className={styles.panel} data-workspace-menu="true">
          <Input
            className={styles.search ?? ''}
            prefix={<MagnifyingGlass size={14} />}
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
              /*
               * 「打开文件夹」那一枚是这一行的**兄弟而不是子元素**：按钮套按钮在 HTML
               * 里非法，且点它会连带切到那个工作区去——用户想看一眼目录，结果换了地方。
               */
              <div key={workspace.id} className={styles.hoverRow}>
                <Button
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
                {props.onReveal === undefined ? null : (
                  <Button
                    type="text"
                    htmlType="button"
                    className={styles.rowAction ?? ''}
                    data-reveal-workspace={workspace.id}
                    aria-label="打开工作区文件夹"
                    title="在文件管理器中打开"
                    icon={<FolderOpen size={13} />}
                    onClick={(event) => {
                      event.stopPropagation();
                      setOpen(false);
                      props.onReveal?.(workspace.id);
                    }}
                  />
                )}
              </div>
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
                  void openPickedFolder(props.onCreate, pickFolder);
                }}
              >
                <FolderOpen size={14} />
                <span>打开本地文件夹</span>
              </Button>
            </div>
          )}
        </div>
      </DocumentOverlay>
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
  pick: () => Promise<string | undefined>,
): Promise<void> {
  const path = await pick();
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
