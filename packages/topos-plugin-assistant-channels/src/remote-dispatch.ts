import type { AgentRequest, PlatformInputOutcome } from '@topos/plugin-node-api';

import type { AssistantProfile } from './assistant-store.js';
import { legacyAssistantId } from './assistant-store.js';
import {
  createRemoteAnswer,
  QUESTION_NOTICE_PREFIX,
  remoteQuestionText,
  startRemoteProgress,
  type RemoteInteractionAnswer,
  type RemoteInteractionNotice,
} from './remote-interaction.js';
import type { RemoteMessageMaterializer } from './remote-message.js';
import { createRemoteQuestionForwarder, type RemoteQuestionPort } from './remote-question.js';
import type { RemoteRunEnvelope } from './remote-run.js';
import { waitForRemoteRun } from './remote-run.js';
import type { Binding, Connection, ConnectorStore, InboxItem, TaskDispatch } from './types.js';

interface RemoteDispatchSession {
  readonly phase?: string | undefined;
  readonly activeInputId?: string | undefined;
}

export interface RemoteDispatchPort {
  readOutcome(binding: Binding, item: InboxItem): Promise<PlatformInputOutcome>;
  session(sessionId: string): RemoteDispatchSession | undefined;
  createSession(sessionId: string, workspaceId: string): Promise<unknown>;
  submit(connection: Connection, binding: Binding, item: InboxItem, text: string): Promise<unknown>;
  listPending: RemoteQuestionPort['listPending'];
  pending(
    id: string,
  ):
    { readonly id: string; readonly sessionId: string; readonly request: AgentRequest } | undefined;
  answer(sessionId: string, id: string, answer: RemoteInteractionAnswer): boolean;
  cancel(sessionId: string): void;
  subscribe(listener: (envelope: RemoteRunEnvelope) => void): (() => void) | void;
}

interface RemoteDispatchOptions {
  readonly routing: Pick<ConnectorStore, 'read'>;
  readonly assistants: { list(): Promise<readonly AssistantProfile[]> };
  readonly notify: RemoteInteractionNotice;
  readonly messages: RemoteMessageMaterializer;
  readonly port: RemoteDispatchPort;
  readonly interruptedText: string;
}

export function createRemoteTaskDispatch(options: RemoteDispatchOptions): TaskDispatch {
  const { routing, assistants, notify, messages, port, interruptedText } = options;
  const activeProgress = new Map<string, ReturnType<typeof startRemoteProgress>>();
  const questions = createRemoteQuestionForwarder({
    routing,
    activeProgress,
    notify,
    port: {
      listPending: port.listPending,
      hasPending: (id) => port.pending(id) !== undefined,
      activeInputId: (sessionId) => port.session(sessionId)?.activeInputId,
      subscribe: (listener) => {
        port.subscribe(listener);
      },
    },
  });
  const runs = new Map<string, { superseded: boolean }>();
  const dispatch: TaskDispatch = async (connection, binding, item) => {
    questions.remember(binding, item.id, connection.targetSessionId === binding.sessionId);
    const read = () => port.readOutcome(binding, item);
    const prior = await read();
    const phase = port.session(binding.sessionId)?.phase;
    if (prior.settled) {
      await cancelTransientNotices(notify, binding, item, true);
      return { text: prior.text, attachments: prior.attachments };
    }
    if (prior.seen && phase !== 'running' && phase !== 'needs-input') {
      await cancelTransientNotices(notify, binding, item, true);
      return interruptedText;
    }
    await cancelTransientNotices(notify, binding, item, false);
    if (port.session(binding.sessionId) === undefined) {
      await port.createSession(binding.sessionId, binding.workspaceId);
    }
    await assertAssistantAvailable(assistants, connection, binding);
    const progress = startRemoteProgress(notify, binding, item);
    activeProgress.set(binding.sessionId, progress);
    if (phase === 'needs-input') {
      questions.forward(binding.sessionId);
    }
    const run = { superseded: false };
    runs.set(binding.sessionId, run);
    return waitForRemoteRun({
      run,
      notify,
      binding,
      item,
      priorSeen: prior.seen,
      progress,
      activeProgress,
      read,
      inputText: () => messages.input(binding, item),
      submit: (text) => port.submit(connection, binding, item, text),
      subscribe: (listener) => port.subscribe(listener) ?? (() => undefined),
    }).finally(() => {
      if (runs.get(binding.sessionId) === run) {
        runs.delete(binding.sessionId);
      }
    });
  };
  dispatch.pendingAnswerId = (connection, binding) => {
    if (connection.targetSessionId !== binding.sessionId) {
      questions.remember(binding);
      return port.listPending(binding.sessionId)[0]?.id;
    }
    return questions.owns(binding) ? port.listPending(binding.sessionId)[0]?.id : undefined;
  };
  dispatch.answer = createRemoteAnswer({
    port: {
      pending: port.pending,
      answer: port.answer,
      cancel: port.cancel,
    },
    notify,
    activeProgress,
    runs,
    owns: questions.owns,
    messageContent: messages.content,
    questionText: remoteQuestionText,
  });
  return dispatch;
}

async function assertAssistantAvailable(
  assistants: RemoteDispatchOptions['assistants'],
  connection: Connection,
  binding: Binding,
): Promise<void> {
  const profiles = await assistants.list();
  const profile = profiles.find(
    (one) => one.id === (connection.assistantId ?? legacyAssistantId(connection.id)),
  );
  if (profile !== undefined && (!profile.enabled || profile.workspaceId !== binding.workspaceId)) {
    throw new Error('助理设置已改变，请从助理入口检查后重试。');
  }
}

async function cancelTransientNotices(
  notify: RemoteInteractionNotice,
  binding: Binding,
  item: InboxItem,
  includeQuestions: boolean,
): Promise<void> {
  await notify.cancel?.(binding, `${item.id}:progress:`).catch(() => undefined);
  if (includeQuestions) {
    await notify.cancel?.(binding, QUESTION_NOTICE_PREFIX).catch(() => undefined);
  }
}
