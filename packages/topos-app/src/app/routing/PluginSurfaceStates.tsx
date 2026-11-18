import { Button } from '@topos/ui/controls.js';
import type { ReactNode } from 'react';

import styles from './plugin-surface-host.module.css';
import { SURFACE_LOAD_TIMEOUT_MS, type SurfaceFailureReason } from './plugin-surface-load.js';

/**
 * 正停在一个插件页上、所属插件被停用（design §23.19 S-APP-26c）：原位说清楚，并给出真实存在的
 * 下一步。标题取 manifest 的界面标题，平台不认识它是哪一页。
 */
export function DisabledRouteState(props: {
  readonly title: string;
  readonly onOpenPlugins: () => void;
}) {
  return (
    <section
      aria-live="polite"
      className={styles.state}
      data-surface-state="disabled"
      role="status"
    >
      <div>
        <p>{`「${props.title}」所属插件已停用，此页面暂不可用。如需重新使用，请在「插件」页启用。`}</p>
        <Button className={styles.stateAction ?? ''} onClick={props.onOpenPlugins}>
          前往「插件」页
        </Button>
      </div>
    </section>
  );
}

export function FailedState(props: {
  readonly reason: SurfaceFailureReason;
  readonly title: string;
  readonly focusRetry: boolean;
  readonly onRetry: () => void;
}) {
  return (
    <SurfaceState
      state="failed"
      reason={props.reason}
      text={failureText(props.reason, props.title)}
      action={
        <Button
          autoFocus={props.focusRetry}
          className={styles.stateAction ?? ''}
          onClick={props.onRetry}
        >
          重新加载
        </Button>
      }
    />
  );
}

function failureText(reason: SurfaceFailureReason, title: string): string {
  const next = '请重新加载；如仍失败，请打开「插件」页检查相关插件状态。';
  if (reason === 'timeout') {
    return `「${title}」未在 ${String(SURFACE_LOAD_TIMEOUT_MS / 1_000)} 秒内完成加载。${next}`;
  }
  if (reason === 'resource') {
    return `「${title}」未能打开，插件界面在加载或启动时出错。${next}`;
  }
  if (reason === 'address') {
    return `「${title}」未能打开，界面加载地址不可用。${next}`;
  }
  return `「${title}」未能打开，未能取得打开界面所需的会话信息。${next}`;
}

export function SurfaceState(props: {
  readonly state: string;
  readonly reason?: SurfaceFailureReason | undefined;
  readonly text: string;
  readonly action?: ReactNode | undefined;
}) {
  return (
    <section
      aria-live="polite"
      className={styles.state}
      data-surface-state={props.state}
      data-surface-failure={props.reason}
      role={props.state === 'failed' ? 'alert' : 'status'}
    >
      <div>
        <p>{props.text}</p>
        {props.action}
      </div>
    </section>
  );
}
