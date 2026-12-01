import { Button } from '@topos/ui/controls.js';
import { Archive } from '@topos/ui/icons.js';
import { memo, type ReactNode } from 'react';

import { type UiSession } from '@/features/conversation/model/session.js';
import { MentionText } from '../../../shared/ui/MentionText.js';
import styles from '../../../shared/ui/sidebar.module.css';
import { ProviderIcon } from '@/shared/ui/ProviderIcon.js';
import { SessionStatus } from './SessionStatus.js';
import {
  relativeSessionTime,
  sessionDateTime,
} from '@/features/conversation/model/session-time.js';

/**
 * **`memo` 过，且处理器收的是任务本身而不是闭包。**
 *
 * 界面状态挂在根部一个 reducer 上，任何一条会话的任何一帧都会让侧栏重渲。行组件不
 * memo、或每行拿一个现造的 `() => onSelect(session)`，展开「查看更多」后每一帧都要把
 * 全部任务行重画一遍——实测 1000 条任务时每帧 119ms。上游要交**身份稳定**的处理器
 * （`useStableCallback`），这一行才只在自己那条任务变了时重画。
 */
export const SidebarSessionRow = memo(function SidebarSessionRow(props: {
  session: UiSession;
  current: boolean;
  actions?: ReactNode;
  time?: number | undefined;
  onSelect: (session: UiSession) => void;
  onArchive?: ((sessionId: string) => void) | undefined;
  /** 「现在」。由侧栏每分钟换一次（`useMinuteNow`），行才会自己把「N 分钟前」往前走。 */
  now?: number | undefined;
}) {
  const { session, onSelect } = props;
  return (
    <div
      className={styles.hoverRow}
      data-has-row-action={String(props.onArchive !== undefined || props.actions !== undefined)}
    >
      <SessionButton
        session={session}
        current={props.current}
        now={props.now}
        time={props.time}
        onClick={() => onSelect(session)}
      />
      {props.actions}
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
});

function SessionButton(props: {
  session: UiSession;
  current: boolean;
  now?: number | undefined;
  time?: number | undefined;
  onClick: () => void;
}) {
  const createdAt = props.time ?? props.session.createdAt;
  const sourceIcon = props.session.presentation?.executorIcon ?? props.session.presentation?.icon;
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
      <span className={styles.statusSlot} data-session-status-slot>
        <SessionStatus session={props.session} />
      </span>
      {sourceIcon === undefined ? null : (
        <span className={styles.sourceSlot} data-session-source aria-hidden="true">
          <ProviderIcon icon={sourceIcon} size={18} />
        </span>
      )}
      <span className={styles.rowLabel} data-session-label>
        <MentionText text={props.session.preview ?? props.session.sessionId} />
      </span>
      {createdAt === undefined ? null : (
        <time
          className={styles.rowTime}
          data-session-time={createdAt}
          dateTime={new Date(createdAt).toISOString()}
          title={`${props.time === undefined ? '创建' : '更新'}于 ${sessionDateTime(createdAt)}`}
        >
          {relativeSessionTime(createdAt, props.now)}
        </time>
      )}
    </Button>
  );
}
