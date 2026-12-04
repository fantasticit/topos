import { LoaderCircle, Unlink as LinkBreak } from '@topos/ui/icons.js';
import { useEffect, useRef, type ReactNode } from 'react';

import styles from './plugin-surface-host.module.css';
import { useDelayedSurfaceFeedback } from './use-delayed-surface-feedback.js';

/**
 * 断连时在内容顶部出说明条的布局（UX 断连保留）：页面型自有一整块版面，说明条放得下、也只此一处。
 * 非页面型（inline / popover）嵌在别人的版面里——输入框那一行、浮层、转录卡——只冻结、尺寸不变，
 * 断连由工作栏「未连接」统一表达；但挂载点声明自己处在遮挡工作栏的弹窗里（`coversWorkbar`）时
 * 工作栏看不见，同样出说明条（断连保留 补充规则，初稿 v3）。判据只看目录里的 `layout` 与
 * 这一个容器事实，不看槽位、不看插件。
 */
const NOTICE_LAYOUTS: ReadonlySet<string> = new Set(['page', 'workspace', 'panel']);

export function LoadingSurface(props: {
  readonly ready: boolean;
  readonly layout: string;
  readonly delayFeedback: boolean;
  readonly compactFeedback?: boolean;
  readonly actionFeedback?: boolean;
  readonly focus: boolean;
  /** 断连冻结（断连状态 / 断连保留）：内容留在原位、不可交互；页面型布局顶部再出一条说明。 */
  readonly frozen?: boolean | undefined;
  /** 挂载点处在遮挡工作栏的弹窗里：非页面型断连也出说明条。 */
  readonly coversWorkbar?: boolean | undefined;
  readonly children: ReactNode;
}) {
  const container = useRef<HTMLDivElement>(null);
  const showSkeleton = useDelayedSurfaceFeedback(props.ready, props.delayFeedback);
  const notice =
    props.frozen === true && (NOTICE_LAYOUTS.has(props.layout) || props.coversWorkbar === true);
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
      data-surface-notice={notice ? 'true' : undefined}
      aria-busy={!props.ready}
      tabIndex={props.focus ? -1 : undefined}
    >
      {notice ? <FrozenNotice /> : null}
      {props.children}
      {showSkeleton ? (
        <SurfaceSkeleton
          compact={props.compactFeedback === true}
          action={props.actionFeedback === true}
        />
      ) : null}
    </div>
  );
}

/**
 * 断连说明（断连状态 三段式）。判据只有一处（连接状态）；以断链图标的形状与文字表达，细边颜色只是
 * 第三重冗余。检视分区整组那一条也用它（断连保留 裁决）：同一状态只有这一句措辞。
 */
export function FrozenNotice(props: {
  readonly className?: string | undefined;
  /** 挂载处自己的标记（如检视分区的定位属性）。 */
  readonly marker?: Readonly<Record<`data-${string}`, string>> | undefined;
}) {
  return (
    <p
      className={props.className ?? styles.frozenNotice}
      data-surface-state="disconnected"
      role="status"
      {...props.marker}
    >
      <LinkBreak aria-hidden="true" size={16} />
      与后台服务的连接已中断，以下为中断前的内容，可能不是最新。连接恢复后将自动更新，无需操作。
    </p>
  );
}

function SurfaceSkeleton({
  compact,
  action,
}: {
  readonly compact: boolean;
  readonly action: boolean;
}) {
  if (action) {
    return (
      <span
        className={styles.actionLoading}
        data-surface-state="loading"
        role="status"
        aria-label="正在打开界面"
      >
        <LoaderCircle size={16} aria-hidden="true" />
      </span>
    );
  }
  if (compact) {
    return (
      <p className={styles.compactLoading} data-surface-state="loading" role="status">
        正在打开界面…
      </p>
    );
  }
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
