import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ExternalAgentPort, ExternalTaskView } from '../model/types.js';

export function useInspectedTask(
  port: ExternalAgentPort,
  sessionId: string,
  initial: ExternalTaskView,
) {
  const [latest, setLatest] = useState(initial);
  const lifetime = useMemo(
    () => ({ active: true, port, sessionId, taskId: initial.id }),
    [port, sessionId, initial.id],
  );
  const task = latest.id === initial.id && latest.revision > initial.revision ? latest : initial;
  const refresh = useCallback(async () => {
    if (!port.inspect) {
      return;
    }
    const next = await port.inspect(sessionId, initial.id);
    if (!lifetime.active) {
      return;
    }
    setLatest((previous) =>
      previous.id !== next.id || previous.revision < next.revision ? next : previous,
    );
  }, [port, sessionId, initial.id, lifetime]);
  useEffect(() => {
    let active = true;
    lifetime.active = true;
    const reload = () => {
      void port
        .inspect?.(sessionId, initial.id)
        .then((next) => {
          if (active) {
            setLatest((previous) =>
              previous.id !== next.id || previous.revision < next.revision ? next : previous,
            );
          }
        })
        .catch(() => {});
    };
    const unsubscribe = port.watch?.(sessionId, reload);
    const timer = setInterval(reload, 5000);
    return () => {
      active = false;
      lifetime.active = false;
      unsubscribe?.();
      clearInterval(timer);
    };
  }, [port, sessionId, initial.id, lifetime]);
  return { task, refresh };
}
