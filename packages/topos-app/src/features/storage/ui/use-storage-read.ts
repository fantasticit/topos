import { useEffect, useState } from 'react';
import type { StoragePort } from '../model/types.js';

type ReadMethod = 'preferences' | 'directories' | 'usage';
type Result<M extends ReadMethod> = Awaited<ReturnType<NonNullable<StoragePort[M]>>>;

/** 仅约束只读等待；超时不取消后台操作，过期结果不得提交到新页面。 */
export function useStorageRead<M extends ReadMethod>(
  port: StoragePort | undefined,
  method: M,
  visible: boolean,
) {
  const [state, setState] = useState<{
    port: StoragePort | undefined;
    value?: Result<M> | undefined;
    error: 'timeout' | 'request' | undefined;
    loading: boolean;
  }>({ port, error: undefined, loading: true });
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!port || !visible) {
      return;
    }
    let active = true;
    setState((previous) => ({
      port,
      value: previous.port === port ? previous.value : undefined,
      error: undefined,
      loading: true,
    }));
    const finish = (value: Result<M> | undefined, error: 'timeout' | 'request' | undefined) => {
      if (!active) {
        return;
      }
      active = false;
      clearTimeout(timer);
      setState({ port, value, error, loading: false });
    };
    const timer = setTimeout(() => finish(undefined, 'timeout'), 5000);
    void Promise.resolve()
      .then(() => port[method]?.() as Promise<unknown> | undefined)
      .then(
        (value) => finish(value as Result<M> | undefined, undefined),
        () => finish(undefined, 'request'),
      );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [port, method, visible, revision]);
  return {
    value: state.port === port ? state.value : undefined,
    error: state.port === port && state.error,
    loading: state.port !== port || state.loading,
    retry: () => setRevision((value) => value + 1),
    saved: (value: Result<M>) => setState({ port, value, error: undefined, loading: false }),
  };
}
