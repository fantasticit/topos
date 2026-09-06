import { type UiSession } from '@/features/conversation/model/session.js';
import { AlertCircle, Clock, Loader, MessageCircleQuestion } from 'lucide-react';
import type { ComponentType } from 'react';
import styles from '../../../shared/ui/sidebar.module.css';

const STATUS_META: Record<
  Exclude<UiSession['phase'], 'idle'>,
  { readonly Icon: ComponentType<{ size?: number }>; readonly label: string }
> = {
  'needs-input': { Icon: MessageCircleQuestion, label: '待确认' },
  error: { Icon: AlertCircle, label: '失败' },
  queued: { Icon: Clock, label: '排队中' },
  running: { Icon: Loader, label: '进行中' },
};

export function SessionStatus(props: { session: UiSession }) {
  const phase = props.session.phase;
  if (phase === 'idle') {
    return null;
  }
  const meta = STATUS_META[phase];
  return (
    <span
      data-testid="session-status"
      data-status={phase}
      aria-label={meta.label}
      title={meta.label}
      className={styles.status}
    >
      <meta.Icon size={13} />
    </span>
  );
}
