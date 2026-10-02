import {
  assistantRoutingStore,
  assistantStore,
  createRemoteAnswer,
  createConnectorStore,
  createRemoteMessageMaterializer,
  createRemoteQuestionForwarder,
  legacyAssistantId,
  QUESTION_NOTICE_PREFIX,
  remoteQuestionText,
  startRemoteProgress,
  waitForRemoteRun,
  type Binding,
  type InboxItem,
  type RemoteInteractionNotice,
  type RemoteInteractionProgress,
  type TaskDispatch,
} from '@topos/plugin-assistant-channels';
import { projectInputOutcome } from '@topos/plugin-node-api';
import type { ToposHost } from '../host.js';
import { readSessionLog } from '../session-logs.js';
import { BRAND_NAME } from '../brand.js';
import { saveUploadFor } from '../uploads.js';
import { USER_STOP_REASON } from '../session-table.js';

export function createConnectorDispatch(
  host: ToposHost,
  notify: RemoteInteractionNotice = async () => undefined,
): TaskDispatch {
  const messages = createRemoteMessageMaterializer(remoteMessagePort(host));
  const activeProgress = new Map<string, RemoteInteractionProgress>();
  const questions = remoteQuestions(host, notify, activeProgress);
  const runs = new Map<string, { superseded: boolean }>();
  const dispatch: TaskDispatch = async (connection, binding, item) => {
    questions.remember(binding, item.id, connection.targetSessionId === binding.sessionId);
    const read = async () =>
      projectInputOutcome(
        (await readSessionLog(host, binding.workspaceId, binding.sessionId)).map(
          (record) => record.value,
        ),
        item.id,
        { failureText: `任务未完成，请在${BRAND_NAME}中查看运行记录。` },
      );
    const prior = await read();
    const phase = host.sessions.get(binding.sessionId)?.phase;
    if (prior.settled) {
      await cancelTransientNotices(notify, binding, item, true);
      return { text: prior.text, attachments: prior.attachments };
    }
    if (prior.seen && phase !== 'running' && phase !== 'needs-input') {
      await cancelTransientNotices(notify, binding, item, true);
      return `上次运行被中断。为避免重复执行，未自动重新提交；请在${BRAND_NAME}中检查任务后重试。`;
    }
    await cancelTransientNotices(notify, binding, item, false);
    if (host.sessions.get(binding.sessionId) === undefined) {
      await host.createSession(binding.sessionId, binding.workspaceId);
    }
    const assistants = await assistantStore(host.process.docs, host.userId).list();
    const profile = assistants.find(
      (one) => one.id === (connection.assistantId ?? legacyAssistantId(connection.id)),
    );
    if (
      profile !== undefined &&
      (!profile.enabled || profile.workspaceId !== binding.workspaceId)
    ) {
      throw new Error('助理设置已改变，请从助理入口检查后重试。');
    }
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
      submit: (text) =>
        host.submit(
          binding.sessionId,
          text,
          connection.sandboxMode,
          connection.modelProfileId,
          undefined,
          item.id,
        ),
      subscribe: (listener) => host.onEnvelope(listener),
    }).finally(() => {
      if (runs.get(binding.sessionId) === run) {
        runs.delete(binding.sessionId);
      }
    });
  };
  dispatch.pendingAnswerId = (connection, binding) => {
    if (connection.targetSessionId !== binding.sessionId) {
      questions.remember(binding);
      return host.requests.list(binding.sessionId)[0]?.id;
    }
    return questions.owns(binding) ? host.requests.list(binding.sessionId)[0]?.id : undefined;
  };
  dispatch.answer = createRemoteAnswer({
    port: {
      pending: (id) => host.requests.get(id),
      answer: (sessionId, id, answer) => host.answerRequest(sessionId, id, answer),
      cancel: (sessionId) => {
        host.abortCurrentRun(sessionId, USER_STOP_REASON);
        host.requests.dropSession(sessionId);
      },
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

function remoteMessagePort(host: ToposHost) {
  return {
    readBlob: (locator: string) => host.process.blobs.get(locator),
    saveUpload: (workspaceId: string, name: string, contentBase64: string) =>
      saveUploadFor(host, workspaceId, name, contentBase64),
  };
}

function remoteQuestions(
  host: ToposHost,
  notify: RemoteInteractionNotice,
  activeProgress: ReadonlyMap<string, RemoteInteractionProgress>,
) {
  return createRemoteQuestionForwarder({
    routing: assistantRoutingStore(
      createConnectorStore(host.process.docs, host.userId),
      assistantStore(host.process.docs, host.userId),
    ),
    activeProgress,
    notify,
    port: {
      listPending: (sessionId) => host.requests.list(sessionId),
      hasPending: (id) => host.requests.get(id) !== undefined,
      activeInputId: (sessionId) => host.sessions.get(sessionId)?.activeInputId,
      subscribe: (listener) => {
        host.onEnvelope(listener);
      },
    },
  });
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
