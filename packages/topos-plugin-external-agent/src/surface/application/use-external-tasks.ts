import { useEffect, useRef, useState } from 'react';
import type { ExternalAgentPort, ExternalBinding, ExternalTaskView } from '../model/types.js';

export function useExternalTasks(port: ExternalAgentPort | undefined, sessionId: string | null) {
  const [state, setState] = useState<{
    port: ExternalAgentPort | undefined;
    sessionId: string | null;
    binding: ExternalBinding | null;
    tasks: readonly ExternalTaskView[];
    error: string;
  }>({
    port: undefined,
    sessionId: null,
    binding: null,
    tasks: [],
    error: '',
  });
  /*
   * 当前那一份，给刷新时比对用。**在写之前比**：用函数式更新交回同一份的话，React 仍会把
   * 挂着这个 hook 的组件（根组件）执行一遍才放弃。
   */
  const latest = useRef(state);
  latest.current = state;
  useEffect(() => {
    if (port === undefined || sessionId === null) {
      return;
    }
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    let refreshing = false;
    let requested = false;
    let active = false;
    let retry = false;
    const refresh = async () => {
      if (disposed) {
        return;
      }
      if (refreshing) {
        requested = true;
        return;
      }
      refreshing = true;
      requested = false;
      retry = false;
      try {
        const [binding, tasks] = await Promise.all([
          port.binding(sessionId),
          port.tasks(sessionId),
        ]);
        active = tasks.some((task) =>
          ['running', 'queued', 'awaiting-authorization'].includes(task.status),
        );
        if (!disposed) {
          /*
           * **答回来的内容没变就不写。** 这个 hook 挂在根组件上，写一次整棵树从根重渲
           * 一遍；而轮询与信封触发的刷新绝大多数时候答回同一份。按序列化结果比，不挑
           * 字段——挑漏一个的下场是界面不刷新。
           */
          const current = latest.current;
          const unchanged =
            current.port === port &&
            current.sessionId === sessionId &&
            current.error === '' &&
            JSON.stringify([current.binding, current.tasks]) === JSON.stringify([binding, tasks]);
          if (!unchanged) {
            setState({ port, sessionId, binding, tasks, error: '' });
          }
        }
      } catch (error) {
        retry = true;
        if (!disposed) {
          setState((current) =>
            current.port === port && current.sessionId === sessionId
              ? { ...current, error: String(error) }
              : { port, sessionId, binding: null, tasks: [], error: String(error) },
          );
        }
      }
      refreshing = false;
      const fallbackDelay = active ? 1500 : 10000;
      if (!disposed && (requested || active || retry || port.watch === undefined)) {
        timer = setTimeout(
          () => {
            void refresh();
          },
          requested ? 100 : fallbackDelay,
        );
      }
    };
    const unsubscribe = port.watch?.(sessionId, () => {
      if (refreshing) {
        requested = true;
        return;
      }
      clearTimeout(timer);
      timer = setTimeout(() => {
        void refresh();
      }, 100);
    });
    void refresh();
    return () => {
      disposed = true;
      clearTimeout(timer);
      unsubscribe?.();
    };
  }, [port, sessionId]);
  return port !== undefined && state.port === port && state.sessionId === sessionId
    ? { binding: state.binding, tasks: state.tasks, error: state.error, loaded: true }
    : IDLE;
}

/** 停用或还没答上来时交回的那一份。常量：每次现造一个空数组会让下游的记忆每帧失效。 */
const IDLE = {
  binding: null,
  tasks: [] as readonly ExternalTaskView[],
  error: '',
  loaded: false,
} as const;
