import { useEffect, useState, useSyncExternalStore } from 'react';
import { CircleAlert, CircleCheck, LoaderCircle } from '@topos/ui/icons.js';
import { Button } from '@topos/ui/controls.js';

import {
  hostConnection,
  type HostConnectionState,
  type HostConnectionStore,
} from '@/platform/host/host-connection.js';
import styles from './host-connection-banner.module.css';

/** 启动时首连超过这么久才出横幅：快的那一下不该闪一条出来。 */
export const FIRST_CONNECT_GRACE_MS = 2_000;
/** 「已重新连接」停留这么久后撤掉。 */
export const RECOVERED_VISIBLE_MS = 2_000;

type BannerKind = 'connecting' | 'reconnecting' | 'failed' | 'recovered';

function kindOf(state: HostConnectionState, graceOver: boolean): BannerKind | undefined {
  if (state.phase === 'connected') {
    return state.recovered ? 'recovered' : undefined;
  }
  if (state.phase === 'connecting') {
    return graceOver ? 'connecting' : undefined;
  }
  return state.phase;
}

/**
 * 正文区顶部的后台服务连接横幅（U21）。工作栏那枚「未连接」照旧保留；这里多说一句处境与下一步。
 *
 * 读屏：常驻一个 `role="status"` 区域（读屏只播报已有区域里的变化）；失败那一档换成
 * `role="alert"`，「重试」可 Tab 到。
 */
export function HostConnectionBanner(props: { readonly store?: HostConnectionStore }) {
  const store = props.store ?? hostConnection;
  const state = useSyncExternalStore(store.subscribe, store.get);
  const graceOver = useGraceElapsed(state.phase === 'connecting');
  useEffect(() => {
    if (!state.recovered) {
      return;
    }
    const timer = setTimeout(() => store.report({ type: 'recovered-shown' }), RECOVERED_VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [state.recovered, store]);
  const kind = kindOf(state, graceOver);
  if (kind === 'failed') {
    return (
      <div role="alert" className={styles.banner} data-host-connection="failed">
        <span className={styles.icon} aria-hidden="true">
          <CircleAlert size={16} />
        </span>
        <div className={styles.text}>
          <p className={styles.title}>无法连接后台服务</p>
          <p className={styles.detail}>后台服务已连续 {state.startFailures} 次启动失败。</p>
          <p className={styles.detail}>
            请点击「重试」；如仍失败，请在「设置 → 关于 → 日志位置」中查看后台服务日志。
          </p>
        </div>
        <Button
          className={styles.retry ?? ''}
          htmlType="button"
          data-host-connection-retry
          onClick={() => store.report({ type: 'retry' })}
        >
          重试
        </Button>
      </div>
    );
  }
  return (
    <div role="status">
      {kind === undefined ? null : (
        <div className={styles.banner} data-host-connection={kind}>
          <span className={styles.icon} aria-hidden="true">
            {kind === 'recovered' ? <CircleCheck size={16} /> : <LoaderCircle size={16} />}
          </span>
          <div className={styles.text}>
            <BannerText kind={kind} attempts={state.attempts} />
          </div>
        </div>
      )}
    </div>
  );
}

function BannerText(props: {
  readonly kind: Exclude<BannerKind, 'failed'>;
  readonly attempts: number;
}) {
  if (props.kind === 'recovered') {
    return <p className={styles.title}>已重新连接</p>;
  }
  if (props.kind === 'connecting') {
    return <p className={styles.title}>正在连接后台服务</p>;
  }
  return (
    <>
      <p className={styles.title}>正在重新连接后台服务（第 {Math.max(1, props.attempts)} 次）</p>
      <p className={styles.detail}>您的草稿已保留，连接恢复后可以继续发送。</p>
    </>
  );
}

/** `active` 持续满 {@link FIRST_CONNECT_GRACE_MS} 后为真；一旦不再 `active` 即复位。 */
function useGraceElapsed(active: boolean): boolean {
  const [elapsed, setElapsed] = useState(false);
  useEffect(() => {
    if (!active) {
      setElapsed(false);
      return;
    }
    const timer = setTimeout(() => setElapsed(true), FIRST_CONNECT_GRACE_MS);
    return () => clearTimeout(timer);
  }, [active]);
  return elapsed;
}
