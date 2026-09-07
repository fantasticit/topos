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
    const refresh = async () => {
      try {
        const [binding, tasks] = await Promise.all([
          port.binding(sessionId),
          port.tasks(sessionId),
        ]);
        if (!disposed) {
          setState({ port, sessionId, binding, tasks, error: '' });
        }
      } catch (error) {
        if (!disposed) {
          setState((current) =>
            current.port === port && current.sessionId === sessionId
              ? { ...current, error: String(error) }
              : { port, sessionId, binding: null, tasks: [], error: String(error) },
          );
        }
      }
      if (!disposed) {
        timer = setTimeout(() => {
          void refresh();
        }, 1500);
      }
    };
    void refresh();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [port, sessionId]);
  return port !== undefined && state.port === port && state.sessionId === sessionId
    ? { binding: state.binding, tasks: state.tasks, error: state.error }
    : { binding: null, tasks: [], error: '' };
}
