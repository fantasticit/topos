import { LinkBreak } from '@phosphor-icons/react';
import { useEffect, useRef, type ReactNode } from 'react';

import styles from './plugin-surface-host.module.css';
import { useDelayedSurfaceFeedback } from './use-delayed-surface-feedback.js';

export function LoadingSurface(props: {
  readonly ready: boolean;
  readonly layout: string;
  readonly delayFeedback: boolean;
  readonly focus: boolean;
  /** 断连冻结（UX S3）：内容留在原位、不可交互，顶部一条说明。 */
  readonly frozen?: boolean | undefined;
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
      data-surface-frozen={props.frozen === true ? 'true' : undefined}
      aria-busy={!props.ready}
      tabIndex={props.focus ? -1 : undefined}
    >
      {props.frozen === true ? <FrozenNotice /> : null}
      {props.children}
      {showSkeleton ? <SurfaceSkeleton /> : null}
    </div>
  );
}

/** 判据只有一处（连接状态）；以断链图标的形状与文字表达，细边颜色只是第三重冗余。 */
function FrozenNotice() {
  return (
    <p className={styles.frozenNotice} data-surface-state="disconnected" role="status">
      <LinkBreak aria-hidden="true" size={16} />
      与后台服务的连接已中断，以下为中断前的内容，可能不是最新。连接恢复后将自动更新，无需操作。
    </p>
  );
}

function SurfaceSkeleton() {
  return (
    <section className={styles.skeleton} data-surface-state="loading" role="status">
      <b className={styles.spinner} aria-hidden="true" />
      <span>正在加载界面…</span>
      <i />
      <i />
      <i />
      <i />
    </section>
  );
}
