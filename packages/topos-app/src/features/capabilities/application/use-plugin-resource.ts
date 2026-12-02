import { useCallback, useEffect, useRef, useState } from 'react';

/** 每次读取独占一个代际，切换连接及卸载后不接纳旧应答。 */
export function usePluginResource<T>(load: (() => Promise<T>) | undefined, revision?: unknown) {
  const [state, setState] = useState<{
    status: 'loading' | 'ready' | 'error' | 'unavailable';
    value?: T;
  }>({ status: load === undefined ? 'unavailable' : 'loading' });
  const generation = useRef(0);
  const refresh = useCallback(
    async (preserve = true) => {
      const current = ++generation.current;
      if (load === undefined) {
        setState({ status: 'unavailable' });
        return;
      }
      setState((previous) => ({ ...(preserve ? previous : {}), status: 'loading' }));
      try {
        const value = await load();
        if (current === generation.current) {
          setState({ status: 'ready', value });
        }
      } catch {
        if (current === generation.current) {
          setState((previous) => ({ ...previous, status: 'error' }));
        }
      }
    },
    [load],
  );
  const invalidate = useCallback(() => {
    ++generation.current;
  }, []);
  useEffect(() => {
    void refresh(false);
    return invalidate;
  }, [refresh, invalidate, revision]);
  return { ...state, refresh };
}
