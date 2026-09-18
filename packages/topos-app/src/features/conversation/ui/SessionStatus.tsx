import { SESSION_PHASE_LABELS } from '@/features/conversation/model/session-phase.js';
import { type UiSession } from '@/features/conversation/model/session.js';
import { ChatCircleDots, CircleNotch, Clock, WarningCircle } from '@phosphor-icons/react';
import type { ComponentType } from 'react';
import styles from '../../../shared/ui/sidebar.module.css';

/** 图标在这里，措辞在 `SESSION_PHASE_LABELS`——那张表命令面板也在用。 */
const STATUS_ICONS: Record<
  Exclude<UiSession['phase'], 'idle'>,
  ComponentType<{ size?: number }>
> = {
  'needs-input': ChatCircleDots,
  error: WarningCircle,
  queued: Clock,
  running: CircleNotch,
};

export function SessionStatus(props: { session: UiSession }) {
  const phase = props.session.phase;
  if (phase === 'idle') {
    return null;
  }
  const Icon = STATUS_ICONS[phase];
  const label = SESSION_PHASE_LABELS[phase];
  return (
    <span
      data-testid="session-status"
      data-status={phase}
      aria-label={label}
      title={label}
      className={styles.status}
    >
      <Icon size={13} />
    </span>
  );
}
