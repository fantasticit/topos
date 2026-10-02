import {
  assistantRoutingStore,
  assistantStore,
  createConnectorStore,
  createRemoteMessageMaterializer,
  createRemoteTaskDispatch,
  type RemoteInteractionNotice,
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
  return createRemoteTaskDispatch({
    routing: assistantRoutingStore(
      createConnectorStore(host.process.docs, host.userId),
      assistantStore(host.process.docs, host.userId),
    ),
    assistants: assistantStore(host.process.docs, host.userId),
    notify,
    messages,
    interruptedText: `上次运行被中断。为避免重复执行，未自动重新提交；请在${BRAND_NAME}中检查任务后重试。`,
    port: {
      readOutcome: async (binding, item) =>
        projectInputOutcome(
          (await readSessionLog(host, binding.workspaceId, binding.sessionId)).map(
            (record) => record.value,
          ),
          item.id,
          { failureText: `任务未完成，请在${BRAND_NAME}中查看运行记录。` },
        ),
      session: (sessionId) => host.sessions.get(sessionId),
      createSession: (sessionId, workspaceId) => host.createSession(sessionId, workspaceId),
      submit: (connection, binding, item, text) =>
        host.submit(
          binding.sessionId,
          text,
          connection.sandboxMode,
          connection.modelProfileId,
          undefined,
          item.id,
        ),
      listPending: (sessionId) => host.requests.list(sessionId),
      pending: (id) => host.requests.get(id),
      answer: (sessionId, id, answer) => host.answerRequest(sessionId, id, answer),
      cancel: (sessionId) => {
        host.abortCurrentRun(sessionId, USER_STOP_REASON);
        host.requests.dropSession(sessionId);
      },
      subscribe: (listener) => host.onEnvelope(listener),
    },
  });
}

function remoteMessagePort(host: ToposHost) {
  return {
    readBlob: (locator: string) => host.process.blobs.get(locator),
    saveUpload: (workspaceId: string, name: string, contentBase64: string) =>
      saveUploadFor(host, workspaceId, name, contentBase64),
  };
}
