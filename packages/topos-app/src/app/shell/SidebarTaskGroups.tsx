import { SidebarSessionRow } from '@/features/conversation/index.js';
import type { UiSession } from '@/features/conversation/model/index.js';
import type { TaskViewPreference } from '@/features/conversation/model/task-view.js';
import type { ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import { t } from '@/shared/i18n/locale.js';
import styles from '@/features/conversation/ui/tasks/task-management.module.css';
export function SidebarTaskGroups(props: {
  sessions: readonly UiSession[];
  view: TaskViewPreference;
  workspaces: readonly ListedWorkspace[];
  currentSessionId: string | null;
  onSelect: (session: UiSession) => void;
  onArchive?: ((id: string) => void) | undefined;
}) {
  const groupOf = (session: UiSession) => {
    if (props.view.groupBy === 'state') {
      return {
        running: t('进行中'),
        'needs-input': t('待确认'),
        error: t('待处理'),
        idle: t('待处理'),
        queued: t('进行中'),
      }[session.phase];
    }
    if (props.view.groupBy === 'date') {
      return session.createdAt
        ? new Intl.DateTimeFormat(document.documentElement.lang || 'zh-CN').format(
            session.createdAt,
          )
        : t('未记录日期');
    }
    return t('任务');
  };
  return (
    <>
      {[...new Set(props.sessions.map(groupOf))].map((group) => (
        <section key={group}>
          <h2 className={styles.notice}>{group}</h2>
          {props.sessions
            .filter((session) => groupOf(session) === group)
            .map((session) => (
              <div key={`${session.workspaceId}/${session.sessionId}`}>
                <SidebarSessionRow
                  session={{
                    ...session,
                    preview: session.preview || session.title || t('未命名任务'),
                  }}
                  current={session.sessionId === props.currentSessionId}
                  onSelect={props.onSelect}
                  onArchive={props.onArchive}
                />
                {props.view.fields.includes('workspace') ? (
                  <small className={styles.notice}>
                    {props.workspaces.find((workspace) => workspace.id === session.workspaceId)
                      ?.name ?? t('工作区')}
                  </small>
                ) : null}
              </div>
            ))}
        </section>
      ))}
    </>
  );
}
