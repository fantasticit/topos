import { useWindowLifecycle } from '@/platform/desktop/use-window-lifecycle.js';
import { useEffect, useState } from 'react';

import { sidecarNoticeOf, subscribeSidecar } from '../../platform/desktop/sidecar-notice.js';
import { openHostBridge, type HostBridge } from '../../platform/host/host-bridge.js';
import { discoverHostEndpoint } from '../../platform/host/host-endpoint.js';
import { watchHostBridge } from '../../platform/host/host-watch.js';
import { hostConnection } from '../../platform/host/host-connection.js';
import { RpcError } from '../../platform/host/rpc-client.js';
import { bootstrapHost } from '../composition/host-commands.js';
import { bootstrapConnectedBridge } from './bootstrap-recovery.js';
import { dispatchEnvelope } from './envelope-priority.js';
import type { LiveAction } from '../composition/live-state.js';

function bootstrapFailureAction(error: unknown): LiveAction {
  return {
    type: 'error',
    message: error instanceof Error ? error.message : String(error),
    ...(error instanceof RpcError ? {} : { source: 'connection' as const }),
  };
}

export function useHostRuntime(
  injected: HostBridge | undefined,
  liveDispatch: (action: LiveAction) => void,
  /** 登记给宿主的窗口种类：主窗口，或只放一条任务的任务窗口（U20）。 */
  kind: 'main' | 'task' = 'main',
): HostBridge | undefined {
  const [bridge, setBridge] = useState<HostBridge | undefined>(injected);
  useWindowLifecycle(
    bridge,
    kind,
    () =>
      liveDispatch({
        type: 'error',
        code: 'WINDOW_LIFECYCLE',
        source: 'connection',
        message: '窗口状态同步暂时失败，系统正在重试。请保留当前内容并等待恢复。',
      }),
    () => liveDispatch({ type: 'error', message: '', clearCode: 'WINDOW_LIFECYCLE' }),
  );
  /*
   * 壳守着 sidecar，崩了会重启并派一条通报过来（`src-tauri/src/lib.rs`）。
   * 接住它翻成人话——「未连接」回答不了"是还没连上、崩了、还是正在重启"，
   * 而这三种处境该做的事完全不同。
   */
  useEffect(
    () =>
      subscribeSidecar(window, (notice) => {
        const said = sidecarNoticeOf(notice);
        if (said !== '') {
          liveDispatch({ type: 'error', message: said, source: 'connection' });
        }
      }),
    [liveDispatch],
  );
  useEffect(() => {
    if (injected !== undefined) {
      setBridge(injected);
      hostConnection.report({ type: 'up' });
      const stop = injected.subscribe((envelope) => {
        dispatchEnvelope(envelope, liveDispatch);
      });
      void bootstrapHost(injected, liveDispatch).catch((error: unknown) => {
        liveDispatch(bootstrapFailureAction(error));
      });
      return stop;
    }
    /*
     * **挂载时读不到端点，不代表这个环境没有宿主。**
     *
     * 此前这里直接 `return`：打包后的 `.app` 里 WebView 从磁盘瞬间加载完，而
     * Rust 要等 sidecar 打印 hello 才 `window.eval` 注入端口——挂载那一刻它必然
     * 还是空的。于是应用永远停在「未连接」，而 sidecar 一直好好跑着（实测 `ps`
     * 里那个子进程在，端口也听着）。开发期碰不到：Vite 把这两个全局量**同步写进
     * 了 HTML**。
     *
     * 交给 `watchHostBridge` 去等——它本来就带退避，且认中止信号。
     */
    const ac = new AbortController();
    void watchHostBridge({
      signal: ac.signal,
      resolveEndpoint: () => discoverHostEndpoint(window),
      connect: (endpoint) => openHostBridge(endpoint),
      onBridge: (next) => {
        setBridge(next);
        hostConnection.report({ type: next === undefined ? 'down' : 'up' });
        if (next === undefined) {
          liveDispatch({ type: 'connected', connected: false });
          return;
        }
        next.subscribe((envelope) => {
          dispatchEnvelope(envelope, liveDispatch);
        });
        void bootstrapConnectedBridge(next, liveDispatch).catch((error: unknown) => {
          liveDispatch(bootstrapFailureAction(error));
        });
      },
      onError: (message) => {
        liveDispatch({ type: 'error', message, source: 'connection' });
      },
      /*
       * 壳先注端口、再派就绪（`lib.rs` 的 `connect_and_report`）。收到就立刻去连，
       * 不再等退避表的下一格——后台服务起得越慢，那一格白等得越久（最多 4 s）。
       */
      wake: (listener) => {
        const stopSidecar = subscribeSidecar(window, (notice) => {
          if (notice.state === 'ready') {
            listener();
          } else if (notice.state === 'failed') {
            hostConnection.report({ type: 'start-failed' });
          }
        });
        // 断连横幅上的「重试」：立刻再试一轮，不等退避表的下一格。
        const stopRetry = hostConnection.onRetry(listener);
        return () => {
          stopSidecar();
          stopRetry();
        };
      },
      onAttemptFailed: () => hostConnection.report({ type: 'attempt-failed' }),
    });
    return () => {
      ac.abort();
    };
  }, [injected, liveDispatch]);
  return bridge;
}
