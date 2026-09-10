import { useEffect, useState } from 'react';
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
          setState({ port, sessionId, binding, tasks, error: '' });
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
    ? { binding: state.binding, tasks: state.tasks, error: state.error }
    : { binding: null, tasks: [], error: '' };
}
