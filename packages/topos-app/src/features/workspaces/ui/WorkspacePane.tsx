import { Button, Input, Tooltip } from 'antd';
import { CheckCircle2, CircleAlert, Clock3, Folder, FolderOpen, Plus, Search } from 'lucide-react';
import { useState } from 'react';

import type { SessionPhase } from '@/platform/host/contracts/client-envelope.js';
import { type ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import { byRecency } from '@/shared/lib/recency.js';
import { cx } from '../../../shared/lib/cx.js';
import { timeTextOf } from '../../../shared/lib/moment-text.js';
import { CreateWorkspaceModal } from './CreateWorkspaceModal.js';
import styles from './workspace-pane.module.css';
interface WorkspaceSession {
  readonly sessionId: string;
  readonly workspaceId?: string | undefined;
  readonly phase: SessionPhase;
  readonly preview?: string | undefined;
  readonly createdAt?: number | undefined;
}

export function WorkspacePane(props: {
  workspaces: readonly ListedWorkspace[];
  sessions: readonly WorkspaceSession[];
  currentId: string;
  onSelect: (workspaceId: string) => void;
  onCreate: (workspaceId: string, root?: string) => void;
  onReveal?: ((workspaceId: string) => void) | undefined;
  onStart: () => void;
}) {
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState('');
  const [today] = useState(() => Date.now());
  const current =
    props.workspaces.find((item) => item.id === props.currentId) ?? props.workspaces[0];
  const recent = byRecency(
    props.sessions.filter((session) => session.workspaceId === current?.id),
  ).slice(0, 5);
  const visibleWorkspaces = props.workspaces.filter((workspace) =>
    workspace.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );
  return (
    <section className={styles.page} data-view="workspaces">
      <header className={styles.header}>
        <div>
          <strong>{props.workspaces.length} 个本地工作区</strong>
          <p>连接本地目录，集中管理任务与文件访问范围。</p>
        </div>
        <Button icon={<Plus size={16} />} onClick={() => setCreating(true)}>
          添加工作区
        </Button>
      </header>
      <div className={styles.split}>
        <section className={styles.list} aria-label="工作区列表">
          <Input
            className={styles.search}
            prefix={<Search size={15} />}
            placeholder="搜索工作区"
            value={query}
            allowClear
            onChange={(event) => setQuery(event.target.value)}
          />
          <div className={styles.listHead}>
            <span>工作区</span>
            <span>任务</span>
          </div>
          {visibleWorkspaces.length === 0 ? (
            <div className={styles.empty}>没有符合条件的工作区，请调整搜索词。</div>
          ) : null}
          {visibleWorkspaces.map((workspace) => {
            const workspaceSessions = props.sessions.filter(
              (session) => session.workspaceId === workspace.id,
            );
            const latest = byRecency(workspaceSessions)[0];
            return (
              <Button
                key={workspace.id}
                htmlType="button"
                className={cx(styles.workspace, workspace.id === current?.id && styles.selected)}
                data-workspace-row={workspace.id}
                data-current={String(workspace.id === current?.id)}
                onClick={() => props.onSelect(workspace.id)}
              >
                <Folder size={17} />
                <span className={styles.workspaceCopy}>
                  <strong>{workspace.name}</strong>
                  <span>
                    {latest?.createdAt === undefined
                      ? '尚无最近活动'
                      : timeTextOf(latest.createdAt, today)}
                  </span>
                </span>
                <span className={styles.count}>{workspaceSessions.length}</span>
              </Button>
            );
          })}
        </section>
        <section className={styles.detail}>
          {current === undefined ? (
            <div className={styles.empty}>新建一个工作区，开始组织你的任务与产物。</div>
          ) : (
            <>
              <header className={styles.detailHead}>
                <span className={styles.folderMark}>
                  <Folder size={21} />
                </span>
                <div>
                  <Tooltip title={current.name} placement="topLeft">
                    <h2>{current.name}</h2>
                  </Tooltip>
                  <Tooltip title={`${String(recent.length)} 个最近任务`} placement="topLeft">
                    <span>{recent.length} 个最近任务</span>
                  </Tooltip>
                </div>
                {props.onReveal === undefined ? null : (
                  <Button
                    className={cx(styles.reveal)}
                    data-workspace-reveal={current.id}
                    icon={<FolderOpen size={15} />}
                    onClick={() => props.onReveal?.(current.id)}
                  >
                    在文件管理器中打开
                  </Button>
                )}
                <Button type="primary" onClick={props.onStart}>
                  开始任务
                </Button>
              </header>
              <div className={styles.summaryBar}>
                <span>本地工作区</span>
                <span>
                  {props.sessions.filter((item) => item.workspaceId === current.id).length} 个任务
                </span>
                <span>{recent.filter((item) => item.phase === 'running').length} 个进行中</span>
              </div>
              <div className={styles.tasksHead}>
                <span>最近任务</span>
                <span>状态</span>
                <span>更新时间</span>
              </div>
              <div className={styles.tasks}>
                {recent.length === 0 ? (
                  <div className={styles.empty}>这个工作区还没有任务。</div>
                ) : (
                  recent.map((session) => (
                    <div key={session.sessionId} className={styles.task}>
                      <SessionIcon phase={session.phase} />
                      <Tooltip title={session.preview ?? session.sessionId} placement="topLeft">
                        <span className={styles.taskName}>
                          {session.preview ?? session.sessionId}
                        </span>
                      </Tooltip>
                      <span className={styles.taskState} data-phase={session.phase}>
                        {sessionPhaseLabel(session.phase)}
                      </span>
                      <span className={styles.taskTime}>
                        {session.createdAt === undefined
                          ? '—'
                          : timeTextOf(session.createdAt, today)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </section>
      </div>
      <CreateWorkspaceModal
        open={creating}
        onClose={() => setCreating(false)}
        onConfirm={props.onCreate}
      />
    </section>
  );
}

function sessionPhaseLabel(phase: WorkspaceSession['phase']): string {
  if (phase === 'running') {
    return '进行中';
  }
  if (phase === 'queued') {
    return '排队中';
  }
  if (phase === 'needs-input') {
    return '待确认';
  }
  if (phase === 'error') {
    return '失败';
  }
  return '可继续';
}

function SessionIcon(props: { phase: WorkspaceSession['phase'] }) {
  if (props.phase === 'error') {
    return <CircleAlert size={15} data-phase="error" />;
  }
  if (props.phase === 'running' || props.phase === 'queued') {
    return <Clock3 size={15} data-phase={props.phase} />;
  }
  return <CheckCircle2 size={15} data-phase={props.phase} />;
}
