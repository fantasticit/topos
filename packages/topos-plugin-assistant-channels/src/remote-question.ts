import type { AgentRequest } from '@topos/plugin-node-api';

import {
  QUESTION_NOTICE_PREFIX,
  remoteQuestionText,
  type RemoteInteractionNotice,
  type RemoteInteractionProgress,
} from './remote-interaction.js';
import type { RemoteRunEnvelope } from './remote-run.js';
import type { Binding, ConnectorStore } from './types.js';

interface RemotePendingQuestion {
  readonly id: string;
  readonly request: AgentRequest;
}

export interface RemoteQuestionPort {
  listPending(sessionId: string): readonly RemotePendingQuestion[];
  hasPending(id: string): boolean;
  activeInputId(sessionId: string): string | undefined;
  subscribe(listener: (envelope: RemoteRunEnvelope) => void): void;
}

interface RemoteQuestionOptions {
  readonly routing: Pick<ConnectorStore, 'read'>;
  readonly activeProgress: ReadonlyMap<string, RemoteInteractionProgress>;
  readonly notify: RemoteInteractionNotice;
  readonly port: RemoteQuestionPort;
}

export interface RemoteQuestionForwarder {
  forward(sessionId: string): void;
  owns(binding: Binding): boolean;
  remember(binding: Binding, inputId?: string, shared?: boolean): void;
}

export function createRemoteQuestionForwarder(
  options: RemoteQuestionOptions,
): RemoteQuestionForwarder {
  const { routing, activeProgress, notify, port } = options;
  const bindings = new Map<string, Binding>();
  const inputs = new Map<string, string>();
  const sharedSessions = new Set<string>();
  const executingOwnInput = (sessionId: string): boolean =>
    activeProgress.has(sessionId) && port.activeInputId(sessionId) === inputs.get(sessionId);
  const bindingOfSession = async (sessionId: string): Promise<Binding | undefined> => {
    if (sharedSessions.has(sessionId) && !executingOwnInput(sessionId)) {
      return undefined;
    }
    const remembered = bindings.get(sessionId);
    if (remembered !== undefined) {
      return remembered;
    }
    const state = await routing.read();
    const persisted = state.bindings.find((one) => one.sessionId === sessionId);
    if (persisted !== undefined) {
      bindings.set(sessionId, persisted);
      const connection = state.connections.find((one) => one.id === persisted.connectionId);
      if (connection?.targetSessionId === sessionId) {
        sharedSessions.add(sessionId);
      }
    }
    return sharedSessions.has(sessionId) && !executingOwnInput(sessionId) ? undefined : persisted;
  };
  const forward = (sessionId: string): void => {
    activeProgress.get(sessionId)?.pause();
    queueMicrotask(() => {
      void bindingOfSession(sessionId)
        .then((binding) => {
          if (binding === undefined) {
            return;
          }
          for (const pending of port.listPending(sessionId)) {
            void forwardQuestion(notify, port, binding, pending);
          }
        })
        .catch(() => undefined);
    });
  };
  port.subscribe((envelope) => {
    if (envelope.type === 'status' && envelope.phase === 'needs-input') {
      forward(envelope.sessionId ?? '');
    }
  });
  return {
    forward,
    owns: (binding) =>
      executingOwnInput(binding.sessionId) &&
      bindings.get(binding.sessionId)?.id === binding.id &&
      inputs.has(binding.sessionId),
    remember: (binding, inputId, shared = false) => {
      bindings.set(binding.sessionId, binding);
      if (shared) {
        sharedSessions.add(binding.sessionId);
      }
      if (inputId !== undefined) {
        inputs.set(binding.sessionId, inputId);
      }
    },
  };
}

async function forwardQuestion(
  notify: RemoteInteractionNotice,
  port: RemoteQuestionPort,
  binding: Binding,
  pending: RemotePendingQuestion,
): Promise<void> {
  await notify(
    binding,
    remoteQuestionText(pending.request),
    `${QUESTION_NOTICE_PREFIX}${pending.id}`,
  ).finally(() => {
    if (!port.hasPending(pending.id)) {
      return notify.cancel?.(binding, `${QUESTION_NOTICE_PREFIX}${pending.id}`);
    }
  });
}
