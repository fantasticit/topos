import type { TaskViewPreference } from '@/features/conversation/model/index.js';
import {
  Ellipsis as DotsThree,
  Folder,
  FolderOpen,
  Pencil,
  Plus,
  Trash2 as Trash,
} from '@topos/ui/icons.js';
import { Button, Input } from '@topos/ui/controls.js';
import { useWaitIndicator } from '@topos/ui/shared/ui/use-wait-indicator.js';
import { Dropdown } from 'antd';
import { useMemo, useState } from 'react';
import { SidebarTaskGroups } from './SidebarTaskGroups.js';

import { SidebarSessionRow } from '@/features/conversation/index.js';
import type { UiSession } from '@/features/conversation/model/index.js';
import { splitPinnedSessions } from '@/features/conversation/model/pinned-sessions.js';
import { useTaskRowControls } from '@/features/conversation/ui/task-row-controls.js';
import type { ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import { messageOf } from '@/shared/lib/report-error.js';
import { useMinuteNow } from '@/shared/lib/use-minute-now.js';
import { useStableCallback } from '@/shared/lib/use-stable-callback.js';
import { AppModal } from '@/shared/ui/AppOverlay.js';
import styles from '@/shared/ui/sidebar.module.css';

interface WorkspaceGroupsProps {
  readonly view?: TaskViewPreference | undefined;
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
  readonly onRenameWorkspace?:
    ((workspaceId: string, name: string) => Promise<void> | void) | undefined;
  readonly onRemoveWorkspace?: ((workspaceId: string) => Promise<void> | void) | undefined;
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
  const [pending, setPending] = useState<'rename' | 'remove' | null>(null);
  const renameIndicator = useWaitIndicator(pending === 'rename');
  const removeIndicator = useWaitIndicator(pending === 'remove');
  const [dialogError, setDialogError] = useState('');
  /*
   * 两个处理器上游每次渲染都现造（闭包里带着当次的状态），直接往下传会让每一行的
   * `memo` 白做。身份在这里钉住，行为仍取最新一次（理由见 `SidebarSessionRow`）。
   */
  const onSelectSession = useStableCallback(props.onSelectSession);
  const now = useMinuteNow();
  const archiveSession = useStableCallback((sessionId: string) =>
    props.onArchiveSession?.(sessionId),
  );
  const onArchiveSession = props.onArchiveSession === undefined ? undefined : archiveSession;
  const { isPinned } = useTaskRowControls();
  const { pinned, rest: visibleSessions } = useMemo(
    () =>
      splitPinnedSessions(
        props.sessions.filter((one) => one.presentation?.hidden !== true),
        (session) => isPinned?.(session) === true,
      ),
    [props.sessions, isPinned],
  );
  const groups = useMemo(
    () =>
      workspaceGroupsOf(props.workspaces, visibleSessions).filter(
        (group) => !props.hideEmpty || group.sessions.length > 0,
      ),
    [props.workspaces, visibleSessions, props.hideEmpty],
  );
  return (
    <>
      {pinned.length === 0 ? null : (
        <section className={styles.pinnedGroup} data-pinned-group="true">
          <h2 className={styles.archivedHead}>已置顶</h2>
          {pinned.map((session) => (
            <SidebarSessionRow
              key={`${session.workspaceId}/${session.sessionId}`}
              session={session}
              current={session.sessionId === props.currentSessionId}
              onSelect={onSelectSession}
              now={now}
              onArchive={onArchiveSession}
            />
          ))}
        </section>
      )}
      {props.view && props.view.groupBy !== 'workspace' ? (
        <SidebarTaskGroups
          sessions={visibleSessions}
          view={props.view}
          workspaces={props.workspaces}
          currentSessionId={props.currentSessionId}
          onSelect={onSelectSession}
          onArchive={onArchiveSession}
        />
      ) : null}
      {props.view && props.view.groupBy !== 'workspace' ? null : (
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
                    {sessions.length > 0 ? (
                      <span className={styles.workspaceCount}>{sessions.length}</span>
                    ) : null}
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
                            setDialogError('');
                            setRenaming(workspace);
                          }
                          if (key === 'remove') {
                            setDialogError('');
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
                        icon={<DotsThree size={14} />}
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
                        onSelect={onSelectSession}
                        now={now}
                        onArchive={onArchiveSession}
                      />
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
      <AppModal
        open={renaming !== null}
        footer={
          <div className={styles.workspaceDialogActions}>
            <Button disabled={pending === 'rename'} onClick={() => setRenaming(null)}>
              取消
            </Button>
            <Button
              type="primary"
              data-workspace-rename-confirm="true"
              disabled={draftName.trim() === '' || pending === 'rename'}
              disabledReason={
                pending === 'rename' ? '正在保存名称，请稍候。' : '请先输入工作区名称。'
              }
              aria-busy={pending === 'rename'}
              loading={renameIndicator}
              onClick={async () => {
                if (renaming === null) {
                  return;
                }
                setPending('rename');
                setDialogError('');
                try {
                  await props.onRenameWorkspace?.(renaming.id, draftName.trim());
                  setRenaming(null);
                } catch (reason) {
                  setDialogError(`无法重命名工作区：${messageOf(reason)}。请修改名称后重试。`);
                } finally {
                  setPending(null);
                }
              }}
            >
              保存
            </Button>
          </div>
        }
        centered
        destroyOnHidden
      >
        <div className={styles.workspaceDialog} data-workspace-rename-modal="true">
          <strong>重命名工作区</strong>
          <Input
            autoFocus
            data-workspace-rename-input="true"
            value={draftName}
            maxLength={64}
            disabled={pending === 'rename'}
            status={dialogError === '' ? '' : 'error'}
            aria-invalid={dialogError === '' ? undefined : true}
            aria-describedby={dialogError === '' ? undefined : 'workspace-rename-error'}
            onChange={(event) => {
              setDraftName(event.currentTarget.value);
              setDialogError('');
            }}
          />
          {dialogError === '' ? null : (
            <p id="workspace-rename-error" className={styles.workspaceDialogError} role="alert">
              {dialogError}
            </p>
          )}
        </div>
      </AppModal>
      <AppModal
        open={removing !== null}
        footer={
          <div className={styles.workspaceDialogActions}>
            <Button disabled={pending === 'remove'} onClick={() => setRemoving(null)}>
              取消
            </Button>
            <Button
              danger
              type="primary"
              data-workspace-remove-confirm="true"
              aria-busy={pending === 'remove'}
              loading={removeIndicator}
              onClick={async () => {
                if (removing === null) {
                  return;
                }
                setPending('remove');
                setDialogError('');
                try {
                  await props.onRemoveWorkspace?.(removing.id);
                  setRemoving(null);
                } catch (reason) {
                  setDialogError(`${messageOf(reason)}。请稍后重试。`);
                } finally {
                  setPending(null);
                }
              }}
            >
              从列表移除
            </Button>
          </div>
        }
        centered
        destroyOnHidden
      >
        <div className={styles.workspaceDialog} data-workspace-remove-modal="true">
          <strong>从列表中移除工作区？</strong>
          <p>本地目录、任务记录和文件都不会被删除。之后可重新添加这个目录。</p>
          {dialogError === '' ? null : (
            <p className={styles.workspaceDialogError} role="alert">
              {`无法移除工作区：${dialogError}`}
            </p>
          )}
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
  const grouped = new Map<string, UiSession[]>();
  for (const session of sessions) {
    const group = grouped.get(session.workspaceId) ?? [];
    group.push(session);
    grouped.set(session.workspaceId, group);
    if (!known.has(session.workspaceId)) {
      known.set(session.workspaceId, { id: session.workspaceId, name: session.workspaceId });
    }
  }
  return [...known.values()].map((workspace) => ({
    workspace,
    sessions: grouped.get(workspace.id) ?? [],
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
            icon: <Trash size={14} />,
          },
        ]),
  ];
}
