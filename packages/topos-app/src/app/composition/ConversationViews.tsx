import { lazy, Suspense, useState, type ReactNode } from 'react';
import type { SessionReplay } from '@topos/core/observability';
import { Button } from 'antd';
import { CodePreview } from '@/features/library/index.js';
import styles from './conversation-views.module.css';

const LazyTrajectoryPane = lazy(async () => {
  const module = await import('@topos/plugin-trajectory/surface/entry.js');
  return { default: module.TrajectoryPane };
});

export interface ConversationViewsProps {
  readonly children: ReactNode;
  readonly enabled: boolean;
  readonly sessionId: string | null;
  readonly pulse: number;
  readonly load?: ((sessionId: string) => Promise<SessionReplay>) | undefined;
}

export function ConversationViews(props: ConversationViewsProps) {
  const available = props.enabled && props.load !== undefined;
  const [view, setView] = useState<'conversation' | 'trajectory'>('conversation');
  const active = available && view === 'trajectory';
  return (
    <div className={styles.root} data-conversation-view={active ? 'trajectory' : 'conversation'}>
      {available ? (
        <div className={styles.tabs} role="tablist" aria-label="会话视图">
          <Button
            aria-selected={!active}
            className={styles.tabButton ?? ''}
            onClick={() => setView('conversation')}
            role="tab"
            type="text"
          >
            对话
          </Button>
          <Button
            aria-selected={active}
            className={styles.tabButton ?? ''}
            onClick={() => setView('trajectory')}
            role="tab"
            type="text"
          >
            轨迹
          </Button>
        </div>
      ) : null}
      <div className={styles.content}>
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
        ) : (
          props.children
        )}
      </div>
    </div>
  );
}
