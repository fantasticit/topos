import { externalScopeFor } from './external-agent-scope.js';
import { randomUUID } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import {
  inputTaskAuthorizer,
  readExternalBinding,
  readExternalConfig,
  bindExternalSession,
  type AuthorizeTask,
  type ExternalSessionBinding,
  type ExternalSessionSelection,
} from '@topos/plugin-external-agent';
import type { ToposHost } from './host.js';
import type { HostSession, QueuedInput } from './types.js';
import { externalRuntimeFor } from './external-agent-runtime.js';
import { enabledCapabilitiesOf } from './run-host-tools.js';
import { userTurnFrame } from './session-frames.js';
import { prepareExternalInputReferences } from './external-input-references.js';
const controllers = new WeakMap<ToposHost, Map<string, AbortController>>();
const stopping = new WeakMap<ToposHost, Map<string, Promise<void>>>();

async function prepareBoundInput(
  host: ToposHost,
  sessionId: string,
  workspaceId: string,
  input: QueuedInput,
): Promise<{ readonly deliveredText: string; readonly sourceText: string }> {
  const owner = await externalRuntimeFor(host).openSession(workspaceId, sessionId);
  const prepared = await prepareExternalInputReferences(
    owner,
    sessionId,
    input.text,
    host.userId,
    input.externalInputSnapshot,
  );
  return { deliveredText: prepared.deliveredText, sourceText: input.text };
}

async function startExternalSubmission(
  host: ToposHost,
  sessionId: string,
  workspaceId: string,
  input: QueuedInput,
  authorize: AuthorizeTask,
  inputController: AbortController,
  waitForStop: Promise<void> | undefined,
  expectedBinding: ExternalSessionBinding,
): Promise<{
  readonly execution: Promise<void>;
  readonly confirm: () => void;
  readonly reject: (error: unknown) => void;
}> {
  const prepared = deferred<void>();
  const confirmed = deferred<void>();
  const runtime = externalRuntimeFor(host);
  const execute = async (): Promise<void> => {
    await waitForStop;
    if (!(await enabledCapabilitiesOf(host)).has('external-agent')) {
      throw new Error('Agent 运行时插件已停用。');
    }
    await runtime.submit(
      sessionId,
      workspaceId,
      async () => {
        const value = await prepareBoundInput(host, sessionId, workspaceId, input);
        if (inputController.signal.aborted) {
          throw new Error('提交已取消，请重新发送指令。');
        }
        prepared.resolve();
        await confirmed.promise;
        return value;
      },
      authorize,
      inputController.signal,
      input.inputId,
      expectedBinding,
    );
  };
  const execution = execute().catch((error: unknown) => {
    prepared.reject(error);
    throw error;
  });
  void execution.catch(() => undefined);
  try {
    await prepared.promise;
  } catch (error) {
    confirmed.resolve();
    throw error;
  }
  return {
    execution,
    confirm: () => confirmed.resolve(),
    reject: (error: unknown) => confirmed.reject(error),
  };
}

export async function withSessionEngine(
  host: ToposHost,
  session: HostSession,
): Promise<HostSession> {
  const binding = await readExternalBinding(
    host.process.docs,
    session.sessionId,
    externalScopeFor(host, session.sessionId, session.workspaceId),
  );
  return binding === undefined
    ? session
    : { ...session, engine: { agent: binding.agent, project: binding.project } };
}

export async function configureExternalSession(
  host: ToposHost,
  session: HostSession,
  selection: ExternalSessionSelection | undefined,
): Promise<void> {
  if (selection === undefined) {
    return;
  }
  if (!(await enabledCapabilitiesOf(host)).has('external-agent')) {
    throw new Error('Agent 运行时插件已停用。');
  }
  const profile = (await readExternalConfig(host.process.docs)).profiles.find(
    (item) => item.id === selection.agent && item.enabled,
  );
  if (profile === undefined) {
    throw new Error('Agent 运行时档案不存在或已停用。');
  }
  const project = await realpath(selection.project);
  if (!(await stat(project)).isDirectory()) {
    throw new Error('请选择现有项目目录。');
  }
  const context = await externalRuntimeFor(host).openSession(
    session.workspaceId,
    session.sessionId,
  );
  const binding = await readExternalBinding(
    host.process.docs,
    session.sessionId,
    externalScopeFor(host, session.sessionId, session.workspaceId),
  );
  if (binding === undefined && (await context.log.records()).length > 0) {
    throw new Error('已有原生会话不能切换执行引擎，请创建新会话。');
  }
  await bindExternalSession(host.process.docs, {
    engine: 'external',
    userId: host.userId,
    workspaceId: session.workspaceId,
    sessionId: session.sessionId,
    agent: profile.id,
    project,
    ...(binding?.taskId === undefined ? {} : { taskId: binding.taskId }),
  });
  await context.log.append([
    {
      type: 'extension',
      extType: 'topos.external-agent.binding',
      payload: { agent: profile.id, project },
      at: Date.now(),
    },
  ]);
}

export async function routeExternalInput(
  host: ToposHost,
  sessionId: string,
  input: QueuedInput,
): Promise<boolean> {
  const binding = await readExternalBinding(
    host.process.docs,
    sessionId,
    externalScopeFor(host, sessionId),
  );
  if (binding === undefined) {
    return false;
  }
  const runtime = externalRuntimeFor(host);
  await runtime.ready;
  const manager = runtime.manager;
  let sessionControllers = controllers.get(host);
  if (sessionControllers === undefined) {
    sessionControllers = new Map();
    controllers.set(host, sessionControllers);
  }
  let controller = sessionControllers.get(sessionId);
  if (controller === undefined || controller.signal.aborted) {
    controller = new AbortController();
    sessionControllers.set(sessionId, controller);
  }
  const inputController = controller;
  let stops = stopping.get(host);
  if (stops === undefined) {
    stops = new Map();
    stopping.set(host, stops);
  }
  const sessionStops = stops;
  host.sessions.bindAbort(sessionId, () => {
    inputController.abort();
    host.requests.dropSession(sessionId);
    const stopped = readExternalBinding(
      host.process.docs,
      sessionId,
      externalScopeFor(host, sessionId),
    ).then(async (current) => {
      if (current?.taskId !== undefined) {
        await manager.cancel(current.taskId, sessionId);
        await manager.wait(current.taskId, sessionId);
      }
    });
    sessionStops.set(sessionId, stopped);
    void stopped
      .catch((error: unknown) => {
        if (host.sessions.get(sessionId) !== undefined) {
          host.emitStatus(sessionId, 'idle', String(error));
        }
      })
      .finally(() => {
        if (sessionStops.get(sessionId) === stopped) {
          sessionStops.delete(sessionId);
        }
      });
  });
  const journal = host.journalOf(sessionId, randomUUID());
  const authorize = inputTaskAuthorizer(async (request) => {
    if (input.preapproval !== undefined) {
      return { outcome: 'unavailable' };
    }
    const id = randomUUID();
    const pending = host.requests.parkInput(sessionId, id, request);
    host.emitFrame(sessionId, journal.request(id, request));
    host.emitStatus(sessionId, 'needs-input');
    return pending;
  }, inputController.signal);
  const submission = await startExternalSubmission(
    host,
    sessionId,
    binding.workspaceId,
    input,
    authorize,
    inputController,
    sessionStops.get(sessionId),
    binding,
  );
  try {
    if (inputController.signal.aborted) {
      throw new Error('提交已取消，请重新发送指令。');
    }
    host.emitFrame(sessionId, userTurnFrame(input.text, input.at));
    host.emitStatus(sessionId, 'running');
    submission.confirm();
  } catch (error) {
    submission.reject(error);
    throw error;
  }
  void submission.execution.catch((error: unknown) => {
    if (!inputController.signal.aborted) {
      host.emitStatus(sessionId, 'idle', String(error));
    }
  });
  return true;
}

function deferred<T>(): {
  readonly promise: Promise<T>;
  readonly resolve: (value: T | PromiseLike<T>) => void;
  readonly reject: (reason?: unknown) => void;
} {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
