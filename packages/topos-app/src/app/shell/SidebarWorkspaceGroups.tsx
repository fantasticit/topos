import { Button, Dropdown, Input } from 'antd';
import { Folder, FolderOpen, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';

import { SidebarSessionRow } from '@/features/conversation/index.js';
import type { UiSession } from '@/features/conversation/model/index.js';
import type { ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import { AppModal } from '@/shared/ui/AppOverlay.js';
import styles from '@/shared/ui/sidebar.module.css';

interface WorkspaceGroupsProps {
  readonly workspaces: readonly ListedWorkspace[];
  readonly sessions: readonly UiSession[];
  readonly currentWorkspaceId: string;
  readonly currentSessionId: string | null;
  readonly hideEmpty?: boolean | undefined;
  readonly onSelectWorkspace?: ((workspaceId: string) => void) | undefined;
  readonly onSelectSession: (session: UiSession) => void;
  readonly onNewTask?: ((workspaceId: string) => void) | undefined;
  readonly onArchiveSession?: ((sessionId: string) => void) | undefined;
  readonly onRevealWorkspace?: ((workspaceId: string) => void) | undefined;
  readonly onRenameWorkspace?: ((workspaceId: string, name: string) => void) | undefined;
  readonly onRemoveWorkspace?: ((workspaceId: string) => void) | undefined;
}

interface WorkspaceGroup {
  readonly workspace: ListedWorkspace;
  readonly sessions: readonly UiSession[];
}

export function SidebarWorkspaceGroups(props: WorkspaceGroupsProps) {
  const [collapsed, setCollapsed] = useState<Readonly<Record<string, boolean>>>({});
  const [renaming, setRenaming] = useState<ListedWorkspace | null>(null);
  const [removing, setRemoving] = useState<ListedWorkspace | null>(null);
  const [draftName, setDraftName] = useState('');
  const groups = workspaceGroupsOf(props.workspaces, props.sessions).filter(
    (group) => !props.hideEmpty || group.sessions.length > 0,
  );
  return (
    <>
      <div className={styles.workspaceGroups} data-workspace-groups="true">
        {groups.map(({ workspace, sessions }) => {
          const isCollapsed = collapsed[workspace.id] === true;
          return (
            <section
              key={workspace.id}
              className={styles.workspaceGroup}
              data-workspace-group={workspace.id}
              data-current={String(workspace.id === props.currentWorkspaceId)}
            >
              <div className={styles.workspaceRow}>
                <Button
                  type="text"
                  className={styles.workspaceButton ?? ''}
                  data-select-workspace={workspace.id}
                  aria-expanded={!isCollapsed}
                  onClick={() => {
                    setCollapsed((current) => ({ ...current, [workspace.id]: !isCollapsed }));
                    props.onSelectWorkspace?.(workspace.id);
                  }}
                >
                  <span
                    className={styles.workspaceFolderIndicator}
                    data-workspace-folder-state={isCollapsed ? 'closed' : 'open'}
                    aria-hidden="true"
                  >
                    {isCollapsed ? <Folder size={13} /> : <FolderOpen size={13} />}
                  </span>
                  <span className={styles.workspaceName}>{workspace.name}</span>
                  <span className={styles.workspaceCount}>{sessions.length}</span>
                </Button>
                {props.onNewTask === undefined ? null : (
                  <Button
                    type="text"
                    size="small"
                    className={styles.workspaceAction ?? ''}
                    data-new-task-workspace={workspace.id}
                    aria-label="在此工作区新建任务"
                    icon={<Plus size={14} />}
                    onClick={() => props.onNewTask?.(workspace.id)}
                  />
                )}
                {hasWorkspaceActions(props) ? (
                  <Dropdown
                    trigger={['click']}
                    menu={{
                      items: workspaceMenuItems(props),
                      onClick: ({ key }) => {
                        if (key === 'reveal') {
                          props.onRevealWorkspace?.(workspace.id);
                        }
                        if (key === 'rename') {
                          setDraftName(workspace.name);
                          setRenaming(workspace);
                        }
                        if (key === 'remove') {
                          setRemoving(workspace);
                        }
                      },
                    }}
                  >
                    <Button
                      type="text"
                      size="small"
                      className={styles.workspaceAction ?? ''}
                      data-sidebar-workspace-menu={workspace.id}
                      aria-label="更多工作区操作"
                      icon={<MoreHorizontal size={14} />}
                    />
                  </Dropdown>
                ) : null}
              </div>
              {isCollapsed ? null : (
                <div className={styles.workspaceTasks}>
                  {sessions.map((session) => (
                    <SidebarSessionRow
                      key={session.sessionId}
                      session={session}
                      current={session.sessionId === props.currentSessionId}
                      onClick={() => props.onSelectSession(session)}
                      onArchive={props.onArchiveSession}
                    />
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </div>
      <AppModal open={renaming !== null} footer={null} centered destroyOnHidden>
        <div className={styles.workspaceDialog} data-workspace-rename-modal="true">
          <strong>重命名工作区</strong>
          <Input
            autoFocus
            data-workspace-rename-input="true"
            value={draftName}
            maxLength={64}
            onChange={(event) => setDraftName(event.currentTarget.value)}
          />
          <div className={styles.workspaceDialogActions}>
            <Button onClick={() => setRenaming(null)}>取消</Button>
            <Button
              type="primary"
              data-workspace-rename-confirm="true"
              disabled={draftName.trim() === ''}
              onClick={() => {
                if (renaming !== null) {
                  props.onRenameWorkspace?.(renaming.id, draftName.trim());
                }
                setRenaming(null);
              }}
            >
              保存
            </Button>
          </div>
        </div>
      </AppModal>
      <AppModal open={removing !== null} footer={null} centered destroyOnHidden>
        <div className={styles.workspaceDialog} data-workspace-remove-modal="true">
          <strong>从列表中移除工作区？</strong>
          <p>本地目录、任务记录和文件都不会被删除。之后可重新添加这个目录。</p>
          <div className={styles.workspaceDialogActions}>
            <Button onClick={() => setRemoving(null)}>取消</Button>
            <Button
              danger
              type="primary"
              data-workspace-remove-confirm="true"
              onClick={() => {
                if (removing !== null) {
                  props.onRemoveWorkspace?.(removing.id);
                }
                setRemoving(null);
              }}
            >
              从列表移除
            </Button>
          </div>
        </div>
      </AppModal>
    </>
  );
}

function workspaceGroupsOf(
  workspaces: readonly ListedWorkspace[],
  sessions: readonly UiSession[],
): readonly WorkspaceGroup[] {
  const known = new Map(workspaces.map((workspace) => [workspace.id, workspace]));
  for (const session of sessions) {
    if (!known.has(session.workspaceId)) {
      known.set(session.workspaceId, { id: session.workspaceId, name: session.workspaceId });
    }
  }
  return [...known.values()].map((workspace) => ({
    workspace,
    sessions: sessions.filter((session) => session.workspaceId === workspace.id),
  }));
}

function hasWorkspaceActions(props: WorkspaceGroupsProps): boolean {
  return (
    props.onRevealWorkspace !== undefined ||
    props.onRenameWorkspace !== undefined ||
    props.onRemoveWorkspace !== undefined
  );
}

function workspaceMenuItems(props: WorkspaceGroupsProps) {
  return [
    ...(props.onRevealWorkspace === undefined
      ? []
      : [
          {
            key: 'reveal',
            label: <span data-workspace-action="reveal">打开文件夹</span>,
            icon: <FolderOpen size={14} />,
          },
        ]),
    ...(props.onRenameWorkspace === undefined
      ? []
      : [
          {
            key: 'rename',
            label: <span data-workspace-action="rename">重命名</span>,
            icon: <Pencil size={14} />,
          },
        ]),
    ...(props.onRemoveWorkspace === undefined
      ? []
      : [
          {
            key: 'remove',
            label: <span data-workspace-action="remove">从列表中移除</span>,
            danger: true,
            icon: <Trash2 size={14} />,
          },
        ]),
  ];
}
