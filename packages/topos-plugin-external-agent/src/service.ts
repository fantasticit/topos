import { scopeKey, sessionCacheKey } from './scope.js';
import path from 'node:path';
import type { AgentEventSink, ProcessContext, SessionContext } from '@topos/core';
import {
  applyWorkOperation,
  createWorkExecutorRegistry,
  createWorkMutationCoordinator,
  createWorkStore,
  dispatchingWorkStore,
  publishingWorkStore,
  type WorkStore,
  workRootOf,
} from '@topos/plugin-work';
import type { ExternalManagerOptions, ExternalTask, TaskEvent, TaskJournal } from './task-types.js';
import { createExternalManager, type ExternalManager } from './task-manager.js';
import { conversationMessaging } from './conversation-messaging.js';
import { handoffController } from './handoff-control.js';
import { continuationPreparation } from './continuation.js';
import { createTaskJournal } from './task-journal.js';
import { bindExternalSession } from './session-binding.js';
import { EXTERNAL_AGENT_NAMESPACE, readExternalConfig } from './config.js';
import { deliverExternalInbox, deliversToOwnerInbox } from './delivery.js';
import { buildContextPacket } from './context-packet.js';
import { readConversation, type ConversationReadRequest } from './conversation-read.js';

export interface ExternalServiceOptions extends Omit<
  ExternalManagerOptions,
  'docs' | 'journal' | 'work' | 'repairWork' | 'conversationPrompt'
> {
  readonly bridgeFactory?: import('./message-tools.js').MessageBridgeFactory;
  readonly authorizeHandoff?: import('./task-types.js').AuthorizeTask;
  readonly publishedMessage?: import('./conversation-messaging.js').MessagingOptions['published'];
  readonly context: ProcessContext;
  readonly openSession: (workspaceId: string, sessionId: string) => Promise<SessionContext>;
  readonly emitWork: (task: ExternalTask) => AgentEventSink;
  readonly observeExecution?: (task: ExternalTask, event: TaskEvent) => Promise<void>;
}

interface WorkStoreLease {
  readonly token: object;
  readonly store: WorkStore;
}

interface WorkStoreBinding {
  readonly leases: WorkStoreLease[];
  fallback?: Promise<WorkStore> | undefined;
}

/** 两个组合根传入同样的存储与进程端口；这里不构造接缝实现。 */
export function createExternalService(options: ExternalServiceOptions) {
  const stores = new Map<string, WorkStoreBinding>();
  const coordinators = new Map<string, ReturnType<typeof createWorkMutationCoordinator>>();
  const bindings = new Map<string, Promise<void>>();
  const events = options.context.storage.createEventStore<TaskEvent>(
    path.join(options.context.home, 'external-agent', 'users', scopeKey(options.userId), 'events'),
  );
  const manager: ExternalManager = createExternalManager({
    ...options,
    docs: options.context.docs,
    presentationRecorded: options.observeExecution !== undefined,
    ...messagingPorts(() => messaging),
    beforeInstruction: (task, instruction, signal) =>
      continuationPreparation(manager, options.openSession)(task, instruction, signal),
    contextPacket: conversationPacket(options),
    repairWork: (task) => bareWork(options, coordinators, task),
    resultReady: (task) => deliverConversationResult(options, manager, task),
    journal: createTaskJournal(events, options.context.blobs, async (task, event, original) => {
      const session = await options.openSession(task.workspaceId, task.sessionId);
      let binding = bindings.get(task.id);
      if (binding === undefined) {
        binding = bindExternalSession(options.context.docs, {
          engine: 'external',
          userId: options.userId,
          sessionId: task.sessionId,
          workspaceId: task.workspaceId,
          agent: task.profile.id,
          project: task.directory.project,
          taskId: task.id,
        }).catch((error: unknown) => {
          bindings.delete(task.id);
          throw error;
        });
        bindings.set(task.id, binding);
      }
      await binding;
      // 原始流已在任务日志中持久化；公开呈现由 observeExecution 记录，不重复镜像。
      if (event.kind !== 'provider') {
        await session.log.append([
          {
            type: 'extension',
            extType: `${EXTERNAL_AGENT_NAMESPACE}.execution`,
            at: event.at,
            payload: { taskId: task.id, ...event },
          },
        ]);
      }
      if (original.kind === 'submitted' && original.text !== undefined) {
        await session.log.append([
          {
            type: 'user.message',
            text: original.text,
            at: original.at,
            ...(original.inputId === undefined ? {} : { inputId: original.inputId }),
          },
        ]);
      }
      await mirrorResult(session, original, manager.options.journal);
      await options.observeExecution?.(task, original);
    }),
    work: (task) => resolveWorkStore(options, coordinators, stores, manager, task),
  });
  const messaging = createMessaging(manager, options);
  return {
    manager,
    readConversation: conversationReader(options, manager),
    setHandoffsPaused: handoffController(manager, () => messaging),
    ...workStoreAccess(stores),
    clearCaches() {
      stores.clear();
      bindings.clear();
      coordinators.clear();
    },
  };
}

async function resolveWorkStore(
  options: ExternalServiceOptions,
  coordinators: Map<string, ReturnType<typeof createWorkMutationCoordinator>>,
  stores: Map<string, WorkStoreBinding>,
  manager: ExternalManager,
  task: ExternalTask,
): Promise<WorkStore> {
  const key = sessionCacheKey(task.workspaceId, task.ownerSessionId);
  let binding = stores.get(key);
  if (binding === undefined) {
    binding = { leases: [] };
    stores.set(key, binding);
  }
  const leased = binding.leases.at(-1);
  if (leased !== undefined) {
    return leased.store;
  }
  const fallback = binding.fallback ?? createFallbackWork(options, coordinators, manager, task);
  binding.fallback = fallback;
  try {
    const resolved = await fallback;
    return binding.leases.at(-1)?.store ?? resolved;
  } catch (error) {
    if (binding.fallback === fallback) {
      binding.fallback = undefined;
    }
    const leasedAfterFailure = stores.get(key) === binding ? binding.leases.at(-1) : undefined;
    if (leasedAfterFailure !== undefined) {
      return leasedAfterFailure.store;
    }
    if (binding.leases.length === 0 && stores.get(key) === binding) {
      stores.delete(key);
    }
    throw error;
  }
}

function messagingPorts(
  get: () => ReturnType<typeof conversationMessaging> | undefined,
): Pick<ExternalManagerOptions, 'openBridge' | 'afterInstruction'> {
  return {
    openBridge: (task, instruction, signal) =>
      get()?.open(task, instruction, signal) ?? Promise.resolve(undefined),
    afterInstruction: async (task, instruction) => {
      await get()?.drain(task, instruction);
    },
  };
}

function conversationReader(
  options: ExternalServiceOptions,
  manager: ReturnType<typeof createExternalManager>,
) {
  return async (
    taskId: string,
    owner: string,
    workspaceId: string,
    request: ConversationReadRequest,
  ) => {
    const task = await manager.repository.get(taskId, owner, workspaceId);
    const session = await options.openSession(task.workspaceId, task.ownerSessionId);
    return readConversation(await session.log.records(), request);
  };
}

function createMessaging(manager: ExternalManager, options: ExternalServiceOptions) {
  if (!options.bridgeFactory) {
    return undefined;
  }
  return conversationMessaging(manager, {
    factory: options.bridgeFactory,
    openSession: options.openSession,
    published: options.publishedMessage,
    ...(options.authorizeHandoff ? { authorize: options.authorizeHandoff } : {}),
  });
}

function conversationPacket(
  options: ExternalServiceOptions,
): NonNullable<ExternalManagerOptions['contextPacket']> {
  return async (task, text, continuity) => {
    const owner = await options.openSession(task.workspaceId, task.ownerSessionId);
    const config = await readExternalConfig(options.context.docs);
    const safeContinuity =
      config.incrementalContext !== false &&
      task.contextDelivery?.providerSessionId === task.providerSessionId
        ? continuity
        : 'unknown';
    return buildContextPacket(
      await owner.log.records(),
      text,
      task.contextDelivery,
      safeContinuity,
    );
  };
}

async function mirrorResult(session: SessionContext, original: TaskEvent, journal: TaskJournal) {
  if (original.kind === 'result' && original.blob !== undefined) {
    await session.log.append([
      { type: 'assistant.message', text: await journal.text(original.blob), at: original.at },
    ]);
  }
}

function workStoreAccess(stores: Map<string, WorkStoreBinding>) {
  return {
    useWorkStore(workspaceId: string, sessionId: string, store: WorkStore) {
      const key = sessionCacheKey(workspaceId, sessionId);
      let binding = stores.get(key);
      if (binding === undefined) {
        binding = { leases: [] };
        stores.set(key, binding);
      }
      const lease = { token: {}, store };
      binding.leases.push(lease);
      return () => {
        if (stores.get(key) !== binding) {
          return;
        }
        const index = binding.leases.findIndex((entry) => entry.token === lease.token);
        if (index >= 0) {
          binding.leases.splice(index, 1);
        }
        if (binding.leases.length === 0 && binding.fallback === undefined) {
          stores.delete(key);
        }
      };
    },
    releaseWorkStore(workspaceId: string, sessionId: string) {
      stores.delete(sessionCacheKey(workspaceId, sessionId));
    },
  };
}

async function createFallbackWork(
  options: ExternalServiceOptions,
  coordinators: Map<string, ReturnType<typeof createWorkMutationCoordinator>>,
  manager: ExternalManager,
  task: ExternalTask,
): Promise<WorkStore> {
  const registry = createWorkExecutorRegistry({
    executors: { [EXTERNAL_AGENT_NAMESPACE]: manager.executor },
    onStalled(problem) {
      throw new Error(JSON.stringify(problem));
    },
  });
  return dispatchingWorkStore({
    registry,
    store: publishingWorkStore({
      emit: options.emitWork(task),
      store: await bareWork(options, coordinators, task),
    }),
  });
}

async function bareWork(
  options: ExternalServiceOptions,
  coordinators: Map<string, ReturnType<typeof createWorkMutationCoordinator>>,
  task: ExternalTask,
): Promise<WorkStore> {
  const session = await options.openSession(task.workspaceId, task.ownerSessionId);
  const storage = session.workspace.process.storage.createEventStore(
    workRootOf(session.workspace.scope.dir),
  );
  let coordinator = coordinators.get(task.workspaceId);
  if (coordinator === undefined) {
    coordinator = createWorkMutationCoordinator();
    coordinators.set(task.workspaceId, coordinator);
  }
  return createWorkStore({
    session: {
      sessionId: task.ownerSessionId,
      streamId: `session-${task.ownerSessionId}`,
      store: storage,
    },
    workspaceStore: storage,
    applyOperation: applyWorkOperation,
    coordinator,
  });
}

async function deliverConversationResult(
  options: ExternalServiceOptions,
  manager: ReturnType<typeof createExternalManager>,
  task: ExternalTask,
): Promise<void> {
  if (task.delivery === 'conversation' && deliversToOwnerInbox(task)) {
    const owner = await options.openSession(task.workspaceId, task.ownerSessionId);
    await deliverExternalInbox(manager, owner.log, task.workspaceId);
  }
  await options.resultReady?.(task);
}
