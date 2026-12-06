import { useEffect, useRef } from 'react';
import type { WindowLifecycleIdentity } from '@topos/plugin-ui-api';
import type { HostBridge } from '../host/contracts/host-bridge.js';
import { fileDialogInvoke } from './native-invoke.js';
import { attachWindowLifecycle } from './window-lifecycle.js';
import { windowEdits } from '@/shared/ui/window-edit-state.js';

let identity: WindowLifecycleIdentity | undefined;
export function useWindowLifecycle(
  bridge: HostBridge | undefined,
  kind: 'main' | 'task' | 'status' | 'content',
  onError: (error: unknown) => void,
  onRecovered?: () => void,
) {
  const recovered = useRef(onRecovered);
  recovered.current = onRecovered;
  const report = useRef(onError);
  report.current = onError;
  useEffect(() => {
    if (!bridge || !fileDialogInvoke(window)) {
      return;
    }
    let stopped = false;
    let current: Awaited<ReturnType<typeof attachWindowLifecycle>> | undefined;
    const invoke = fileDialogInvoke(window)!;
    const composing = () => windowEdits.composition(true);
    const composed = () => windowEdits.composition(false);
    document.addEventListener('compositionstart', composing, true);
    document.addEventListener('compositionend', composed, true);
    let failed = false;
    const failure = (error: unknown) => {
      if (!stopped && !failed) {
        failed = true;
        report.current(error);
      }
    };
    const recover = () => {
      if (!stopped) {
        failed = false;
        recovered.current?.();
      }
    };
    let connecting = false;
    const start = () => {
      if (stopped || connecting || current) {
        return;
      }
      connecting = true;
      void attachWindowLifecycle(
        bridge,
        kind,
        windowEdits,
        {
          read: async () =>
            identity ??
            ((await invoke('desktop_window_identity_read')) as WindowLifecycleIdentity | null) ??
            undefined,
          remember: async (next) => {
            identity = next;
            await invoke('desktop_window_identity_remember', { identity: next });
          },
        },
        failure,
        recover,
      )
        .then((value) => {
          current = value;
          if (stopped) {
            value.stop();
          }
        })
        .catch((error: unknown) => {
          failure(error);
        })
        .finally(() => {
          connecting = false;
        });
    };
    start();
    // 重连等待旧控制连接退场；就绪后仅补偿漏报，不重新创建窗口身份。
    const tick = window.setInterval(() => {
      if (current) {
        void current.refresh();
      } else {
        start();
      }
    }, 1000);
    return () => {
      stopped = true;
      clearInterval(tick);
      current?.stop();
      document.removeEventListener('compositionstart', composing, true);
      document.removeEventListener('compositionend', composed, true);
    };
  }, [bridge, kind]);
}
