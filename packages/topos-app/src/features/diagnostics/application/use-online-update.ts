import { useCallback, useEffect, useRef, useState } from 'react';
import { fileDialogInvoke } from '@/platform/desktop/native-invoke.js';
import type { OnlineUpdateState } from '../model/online-update.js';
export function useOnlineUpdate(visible: boolean) {
  const [state, setState] = useState<OnlineUpdateState>({ phase: 'idle' });
  const generation = useRef(0);
  const invoke = fileDialogInvoke(window);
  const execute = useCallback(
    async (action: string, enabled?: boolean) => {
      if (!invoke) {
        return;
      }
      const current = ++generation.current;
      if (action === 'check') {
        setState((old) => ({ ...old, phase: 'checking', error: undefined }));
      }
      if (action === 'download') {
        setState((old) => ({ ...old, phase: 'downloading', received: 0 }));
      }
      try {
        const next = (await invoke('desktop_update', { action, enabled })) as OnlineUpdateState;
        if (current === generation.current) {
          setState(next);
        }
      } catch {
        if (current === generation.current) {
          setState((old) => ({
            ...old,
            phase: 'failed',
            error: '更新服务暂不可用，请确认后台连接后重新检查。',
          }));
        }
      }
    },
    [invoke],
  );
  useEffect(() => {
    if (!visible || !invoke) {
      return;
    }
    let active = true;
    // 只读轮询不递增操作代次，不能使手动请求失效。
    const read = async () => {
      const current = generation.current;
      try {
        const next = (await invoke('desktop_update', { action: 'read' })) as OnlineUpdateState;
        if (active && current === generation.current) {
          setState(next);
        }
      } catch {
        /* 手动检查显示可恢复错误；后台读取不反复打断用户。 */
      }
    };
    void read();
    const timer = window.setInterval(() => {
      void read();
    }, 1000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [invoke, visible]);
  return { state, execute, available: invoke !== undefined };
}
