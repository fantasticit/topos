import { useEffect, useRef, type ReactNode } from 'react';

import styles from './plugin-surface-host.module.css';
import { useDelayedSurfaceFeedback } from './use-delayed-surface-feedback.js';

export function LoadingSurface(props: {
  readonly ready: boolean;
  readonly layout: string;
  readonly delayFeedback: boolean;
  readonly focus: boolean;
  readonly children: ReactNode;
}) {
  const container = useRef<HTMLDivElement>(null);
  const showSkeleton = useDelayedSurfaceFeedback(props.ready, props.delayFeedback);
  useEffect(() => {
    if (props.focus && !props.ready) {
      container.current?.focus();
    }
  }, [props.focus, props.ready]);
  return (
    <div
      ref={container}
      className={styles.surface}
      data-surface-layout={props.layout}
      data-surface-ready={props.ready}
      aria-busy={!props.ready}
      tabIndex={props.focus ? -1 : undefined}
    >
      {props.children}
      {showSkeleton ? <SurfaceSkeleton /> : null}
    </div>
  );
}

function SurfaceSkeleton() {
  return (
    <section className={styles.skeleton} data-surface-state="loading" role="status">
      <span>正在加载界面…</span>
      <i />
      <i />
      <i />
      <i />
    </section>
  );
}
