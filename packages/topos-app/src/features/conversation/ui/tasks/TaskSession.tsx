import {
  TaskSessionContext as Context,
  type TaskSessionPort,
  useTaskRequest,
} from './task-session-context.js';
import { ScopedRequestProvider } from '@/shared/ui/ScopedRequest.js';
import { interfaceLocale, subscribeLocale, resolveInterfaceLocale } from '@/shared/i18n/locale.js';
import { TaskManagementProvider } from './TaskManagement.js';
import { MessageEditingProvider } from '../transcript/HistoryEditor.js';
import { useMemo, useSyncExternalStore, useRef, useEffect, useState, type ReactNode } from 'react';
import type { AgentEnvelope } from '@/platform/host/contracts/client-envelope.js';
import { useTaskRuntime } from './TaskRuntime.js';

export function TaskSessionProvider(props: TaskSessionPort & { children: ReactNode }) {
  const { bridge } = useTaskRuntime();
  const locale = useSyncExternalStore(subscribeLocale, interfaceLocale, () => 'zh-CN' as const);
  useEffect(() => {
    let active = true;
    let revision = -1;
    const read = () => {
      void bridge?.call('locale.preferences.get').then(
        (raw) => {
          const value = raw as { effectiveLocale?: string; revision?: number };
          if (
            active &&
            value?.effectiveLocale &&
            typeof value.revision === 'number' &&
            value.revision >= revision
          ) {
            revision = value.revision;
            document.documentElement.lang = resolveInterfaceLocale(value.effectiveLocale);
          }
        },
        () => undefined,
      );
    };
    read();
    const stop = bridge?.subscribe((event) => {
      if (event.type === 'catalog') {
        read();
      }
    });
    return () => {
      active = false;
      stop?.();
    };
  }, [bridge]);
  const connection = useRef({ bridge, generation: 0 });
  if (connection.current.bridge !== bridge) {
    connection.current = { bridge, generation: connection.current.generation + 1 };
  }
  const { workspaceId, sessionId } = props.ref;
  const { phase, rows, replace } = props;
  const [dirty, setDirty] = useState(false);
  useEffect(
    () =>
      bridge?.subscribe((event) => {
        if (
          event.type === 'task.history.changed' &&
          event.kind !== 'fork' &&
          event.ref.workspaceId === workspaceId &&
          event.ref.sessionId === sessionId
        ) {
          setDirty(true);
        }
      }),
    [bridge, workspaceId, sessionId],
  );
  useEffect(() => {
    let active = true;
    if (dirty && bridge && ['idle', 'error'].includes(phase)) {
      void bridge
        .call('task.history.read', { workspaceId, sessionId })
        .then(async (raw) => {
          const history = raw as { historyRevision: number };
          const snapshot = (await bridge.call('task.history.snapshot', {
            workspaceId,
            sessionId,
            expectedRevision: history.historyRevision,
          })) as { envelope: AgentEnvelope };
          if (active) {
            setDirty(false);
            replace(snapshot.envelope, rows);
          }
        })
        .catch(() => undefined);
    }
    return () => {
      active = false;
    };
  }, [dirty, workspaceId, sessionId, phase, rows, bridge, replace]);
  const value = useMemo(
    () => ({
      locale,
      ref: { workspaceId: props.ref.workspaceId, sessionId: props.ref.sessionId },
      rows: props.rows,
      modelProfileId: props.modelProfileId,
      sandboxMode: props.sandboxMode,
      phase: props.phase,
      sessions: props.sessions,
      runtimeControls: props.runtimeControls,
      replace: props.replace,
    }),
    [
      locale,
      props.ref.workspaceId,
      props.ref.sessionId,
      props.rows,
      props.modelProfileId,
      props.sandboxMode,
      props.phase,
      props.sessions,
      props.runtimeControls,
      props.replace,
    ],
  );
  return (
    <Context.Provider value={value}>
      <TaskRequestScope>
        <TaskManagementProvider>
          <MessageEditingProvider
            scopeKey={`${connection.current.generation}/${props.ref.workspaceId}/${props.ref.sessionId}`}
          >
            {props.children}
          </MessageEditingProvider>
        </TaskManagementProvider>
      </TaskRequestScope>
    </Context.Provider>
  );
}

function TaskRequestScope({ children }: { children: ReactNode }) {
  const request = useTaskRequest();
  return <ScopedRequestProvider value={request}>{children}</ScopedRequestProvider>;
}
