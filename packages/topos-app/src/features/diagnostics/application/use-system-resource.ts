import { useCallback, useEffect, useRef, useState } from 'react';
import { useSystemSettings } from './system-context.js';

/** 请求代次同时覆盖切筛选、离开页和重试，迟到响应不能覆盖新范围。 */
export function useSystemResource<T>(
  method: string,
  params: Record<string, unknown> = {},
  visible = true,
) {
  const { port } = useSystemSettings();
  const key = JSON.stringify([method, params]);
  const generation = useRef(0);
  const [state, setState] = useState<{
    key: string;
    port: typeof port;
    data: T | undefined;
    loading: boolean;
    error: string;
  }>({
    key,
    port,
    data: undefined,
    loading: visible,
    error: '',
  });
  const reload = useCallback(async () => {
    const id = ++generation.current;
    if (port === undefined) {
      setState({
        key,
        port,
        data: undefined,
        loading: false,
        error: '后台服务未连接。恢复连接后可重新读取。',
      });
      return;
    }
    setState((old) => ({
      key,
      port,
      data: old.key === key && old.port === port ? old.data : undefined,
      loading: true,
      error: '',
    }));
    try {
      const data = await port.request<T>(
        method,
        (JSON.parse(key) as [string, Record<string, unknown>])[1],
      );
      if (id === generation.current) {
        setState({ key, port, data, loading: false, error: '' });
      }
    } catch {
      if (id === generation.current) {
        setState((old) => ({
          ...old,
          loading: false,
          error: '读取未完成。请检查后台连接后重试。',
        }));
      }
    }
  }, [port, method, key]);
  useEffect(() => {
    if (visible) {
      void reload();
    }
    return () => {
      generation.current += 1;
    };
  }, [reload, visible]);
  const sameScope = state.key === key && state.port === port;
  return {
    data: sameScope ? state.data : undefined,
    loading: state.loading || (!sameScope && visible && port !== undefined),
    error: sameScope ? state.error : '',
    reload,
  };
}
