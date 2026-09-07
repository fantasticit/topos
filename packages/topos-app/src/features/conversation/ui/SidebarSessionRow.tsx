import { Button } from 'antd';
import { Archive } from 'lucide-react';

import { type UiSession } from '@/features/conversation/model/session.js';
import { MentionText } from '../../../shared/ui/MentionText.js';
import styles from '../../../shared/ui/sidebar.module.css';
import { ProviderIcon } from '@/shared/ui/ProviderIcon.js';
import { SessionStatus } from './SessionStatus.js';

export function SidebarSessionRow(props: {
  session: UiSession;
  current: boolean;
  onClick: () => void;
  onArchive?: ((sessionId: string) => void) | undefined;
}) {
  return (
    <div className={styles.hoverRow} data-has-row-action={String(props.onArchive !== undefined)}>
      <SessionButton session={props.session} current={props.current} onClick={props.onClick} />
      {props.onArchive === undefined ? null : (
        <Button
          type="text"
          htmlType="button"
          className={styles.rowAction ?? ''}
          data-archive-session={props.session.sessionId}
          aria-label="归档任务"
          title="归档任务"
          icon={<Archive size={13} />}
          onClick={(event) => {
            event.stopPropagation();
            props.onArchive?.(props.session.sessionId);
          }}
        />
      )}
    </div>
  );
}

function SessionButton(props: { session: UiSession; current: boolean; onClick: () => void }) {
  const createdAt = props.session.createdAt;
  return (
    <Button
      type="text"
      htmlType="button"
      block
      className={styles.row ?? ''}
      data-session={props.session.sessionId}
      data-phase={props.session.phase}
      data-needs-input={String(props.session.phase === 'needs-input')}
      data-current={String(props.current)}
      data-session-title={props.session.preview ?? props.session.sessionId}
      onClick={props.onClick}
    >
      <SessionStatus session={props.session} />
      {props.session.assistantName && <ProviderIcon icon={props.session.assistantIcon} size={18} />}
      <span className={styles.rowLabel}>
        <MentionText text={props.session.preview ?? props.session.sessionId} />
      </span>
      {createdAt === undefined ? null : (
        <time
          className={styles.rowTime}
          data-session-time={createdAt}
          dateTime={new Date(createdAt).toISOString()}
          title={`创建于 ${formatSessionDateTime(createdAt)}`}
        >
          {formatRelativeSessionTime(createdAt)}
        </time>
      )}
    </Button>
  );
}

function formatRelativeSessionTime(value: number, now = Date.now()): string {
  const elapsedMinutes = Math.max(0, Math.floor((now - value) / 60_000));
  if (elapsedMinutes < 1) {
    return '刚刚';
  }
  if (elapsedMinutes < 60) {
    return `${String(elapsedMinutes)} 分钟前`;
  }
  const elapsedHours = Math.floor(elapsedMinutes / 60);
  if (elapsedHours < 24) {
    return `${String(elapsedHours)} 小时前`;
  }
  const elapsedDays = Math.floor(elapsedHours / 24);
  if (elapsedDays < 7) {
    return `${String(elapsedDays)} 天前`;
  }
  return new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' }).format(
    new Date(value),
  );
}

function formatSessionDateTime(value: number): string {
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}
