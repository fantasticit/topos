import { X } from '@phosphor-icons/react';
import { lazy, Suspense, type ReactNode } from 'react';
import type { SessionReplay } from '@topos/core/observability';
import { CodePreview } from '@/features/library/ui/CodePreview.js';
import { AppModal } from '@/shared/ui/AppOverlay.js';
import styles from './conversation-views.module.css';

const LazyTrajectoryPane = lazy(async () => {
  const module = await import('@topos/plugin-trajectory/surface/entry.js');
  return { default: module.TrajectoryPane };
});

export interface ConversationViewsProps {
  readonly children: ReactNode;
  readonly enabled: boolean;
  readonly sessionId: string | null;
  readonly sessionTitle: string;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly pulse: number;
  readonly load?: ((sessionId: string) => Promise<SessionReplay>) | undefined;
}

export function ConversationViews(props: ConversationViewsProps) {
  const available = props.enabled && props.load !== undefined;
  const active = available && props.open;
  return (
    <>
      {props.children}
      <AppModal
        centered
        className={styles.dialog ?? ''}
        closable={{ 'aria-label': '关闭轨迹', closeIcon: <X size={18} /> }}
        destroyOnHidden
        footer={null}
        keyboard
        mask={{ closable: true }}
        onCancel={props.onClose}
        open={active}
        title={
          <span className={styles.dialogTitle}>
            <strong>轨迹</strong>
            <span>{props.sessionTitle}</span>
          </span>
        }
        width={1180}
      >
        <div className={styles.dialogBody} data-trajectory-dialog-content="true">
          {active ? (
            <Suspense fallback={<div className={styles.loading} aria-label="正在打开轨迹" />}>
              <LazyTrajectoryPane
                active
                codePreview={CodePreview}
                load={props.load!}
                pulse={props.pulse}
                sessionId={props.sessionId}
              />
            </Suspense>
          ) : null}
        </div>
      </AppModal>
    </>
  );
}
