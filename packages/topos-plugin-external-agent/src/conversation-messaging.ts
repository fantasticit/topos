import { createHash, randomUUID } from 'node:crypto';
import { PROVIDER_CAPABILITIES } from './provider-capabilities.js';
import type { SessionContext } from '@topos/core';
import { createConversationSubmitter } from './conversation.js';
import { readConversation } from './conversation-read.js';
import { readExternalConfig, requiredText } from './config.js';
import { scopeKey, workspacePrefix } from './scope.js';
import { TaskAdmissionDenied, type TaskAdmissionGuard } from './task-repository.js';
import { handoffReferences, type HandoffReferences } from './handoff-references.js';
import type { ExternalManager } from './task-manager.js';
import type { AuthorizeTask, ExternalTask, TaskInstruction } from './task-types.js';
import type { MessageBridgeFactory, MessageToolHandler } from './message-tools.js';

export interface HandoffReceipt {
  readonly references?: HandoffReferences;
  readonly id: string;
  readonly instructionId: string;
  readonly rootId: string;
  readonly depth: number;
  readonly targets: readonly string[];
  readonly text: string;
  readonly expected: string;
  readonly parallel: boolean;
  readonly fingerprint: string;
  readonly status: 'pending' | 'dispatching' | 'dispatched' | 'failed' | 'uncertain';
  readonly taskIds?: readonly string[];
  readonly error?: string;
}

export interface MessagingOptions {
  readonly published?:
    ((task: ExternalTask, message: { id: string; text: string }) => void) | undefined;
  readonly factory: MessageBridgeFactory;
  readonly openSession: (workspaceId: string, sessionId: string) => Promise<SessionContext>;
  readonly authorize?: AuthorizeTask;
}

/** 绑定身份来自宿主任务，不接受工具参数中的工作区、会话或发送者。 */
export function conversationMessaging(manager: ExternalManager, options: MessagingOptions) {
  const profiles = async () => (await readExternalConfig(manager.options.docs)).profiles;
  const submit = createConversationSubmitter(
    manager,
    profiles,
    async () => `external-${randomUUID()}`,
  );
  return {
    async open(task: ExternalTask, instruction: TaskInstruction, signal: AbortSignal) {
      if (
        !PROVIDER_CAPABILITIES[task.profile.provider].messageBridge ||
        task.origin === 'member' ||
        (task.delivery !== 'conversation' && task.ownerSessionId !== task.sessionId)
      ) {
        return undefined;
      }
      let active = true;
      const inFlight = new Set<Promise<unknown>>();
      const assertCurrent = (latest: ExternalTask) => {
        if (
          !active ||
          signal.aborted ||
          latest.current?.id !== instruction.id ||
          latest.status !== 'running'
        ) {
          throw new Error('该轮次已结束，消息权限已失效。');
        }
      };
      const assertActive = async () => {
        const latest = await manager.repository.get(task.id, task.ownerSessionId, task.workspaceId);
        assertCurrent(latest);
        return latest;
      };
      const handle: MessageToolHandler = async (name, args) => {
        await assertActive();
        if (name === 'conversation_read') {
          const session = await options.openSession(task.workspaceId, task.ownerSessionId);
          return readConversation(await session.log.records(), {
            ...(typeof args.id === 'string' ? { id: args.id } : {}),
            ...(typeof args.afterId === 'string' ? { afterId: args.afterId } : {}),
            ...(typeof args.offset === 'number' ? { offset: args.offset } : {}),
          });
        }
        const requestId = requiredText(args.requestId, '请求标识');
        if (!/^[a-zA-Z0-9_-]{1,80}$/u.test(requestId)) {
          throw new Error('请求标识格式无效。');
        }
        const text = requiredText(args.text, '消息内容');
        if (text.length > 32768) {
          throw new Error('消息过长，请发布文件引用。');
        }
        if (name === 'agent_post_message') {
          return publishMessage(manager, options, task, instruction, requestId, text, assertActive);
        }
        if (name === 'agent_handoff') {
          return enqueueHandoff(
            manager,
            task,
            instruction,
            requestId,
            text,
            args,
            assertActive,
            assertCurrent,
          );
        }
        throw new Error('未知消息工具。');
      };
      const bridge = await options.factory((name, args) => {
        const operation = handle(name, args);
        inFlight.add(operation);
        void operation.finally(() => inFlight.delete(operation)).catch(() => undefined);
        return operation;
      });
      return {
        ...bridge,
        async close() {
          active = false;
          await Promise.allSettled(inFlight);
          await bridge.close();
        },
      };
    },
    drain: (task: ExternalTask, instruction: Pick<TaskInstruction, 'id'>, explicitResume = false) =>
      drainHandoffs(manager, options, submit, task, instruction, explicitResume),
  };
}

async function publishMessage(
  manager: ExternalManager,
  options: MessagingOptions,
  task: ExternalTask,
  instruction: TaskInstruction,
  requestId: string,
  text: string,
  assertActive: () => Promise<ExternalTask>,
) {
  const key = `${instruction.id}:${requestId}`;
  const lock = `${workspacePrefix(task)}/messages/${scopeKey(task.ownerSessionId)}.json`;
  return manager.options.docs.runExclusive!(lock, async () => {
    await assertActive();
    const session = await options.openSession(task.workspaceId, task.ownerSessionId);
    const prior = (await session.log.records()).find(
      ({ value }) =>
        value.type === 'extension' &&
        value.extType === 'topos.external-agent.message' &&
        value.payload.key === key,
    );
    if (prior) {
      if (prior.value.type === 'extension' && prior.value.payload.text !== text) {
        throw new Error('请求标识已用于其他内容。');
      }
      return { published: true, messageId: `${prior.seq}:0` };
    }
    await assertActive();
    const result = await session.log.append([
      {
        type: 'extension',
        extType: 'topos.external-agent.message',
        at: Date.now(),
        payload: {
          key,
          taskId: task.id,
          instructionId: instruction.id,
          author: task.profile.name,
          messageId: key,
          agent: task.profile.name,
          done: true,
          text,
        },
      },
    ]);
    options.published?.(task, { id: key, text });
    return { published: true, messageId: `${result.from}:0` };
  });
}

async function enqueueHandoff(
  manager: ExternalManager,
  task: ExternalTask,
  instruction: TaskInstruction,
  requestId: string,
  text: string,
  args: Record<string, unknown>,
  assertActive: () => Promise<ExternalTask>,
  assertCurrent: (task: ExternalTask) => void,
) {
  const targets = Array.isArray(args.targets) ? args.targets : [];
  if (
    !targets.length ||
    targets.length > 3 ||
    targets.some((target) => typeof target !== 'string') ||
    new Set(targets).size !== targets.length ||
    (targets.length > 1 && args.parallel !== true)
  ) {
    throw new Error('请指定一个接力目标，或明确声明最多三个相互独立的并行目标。');
  }
  const rootId = instruction.chain?.rootId ?? instruction.id;
  const depth = (instruction.chain?.depth ?? 0) + 1;
  const id = `${instruction.id}-${requestId}`;
  const expected = typeof args.expected === 'string' ? args.expected.slice(0, 8192) : '';
  const references = await handoffReferences(manager, task, args, false);
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([targets, text, expected, args.parallel, references]))
    .digest('hex');
  return manager.options.docs.runExclusive!(
    `${workspacePrefix(task)}/chains/${scopeKey(rootId)}.json`,
    async () => {
      const latest = await assertActive();
      const prior = latest.handoffs?.find((one) => one.id === id);
      if (prior) {
        if (prior.fingerprint !== fingerprint) {
          throw new Error('请求标识已用于其他交接。');
        }
        return prior;
      }
      if (latest.handoffs?.some((one) => one.instructionId === instruction.id)) {
        throw new Error('每轮只接受一份交接；多个独立目标请在同一请求中明确声明并行。');
      }
      await handoffReferences(manager, task, args);
      const tasks = await manager.repository.list(task.ownerSessionId, task.workspaceId);
      const count = tasks
        .flatMap((one) => one.handoffs ?? [])
        .filter((one) => one.rootId === rootId)
        .reduce((sum, one) => sum + one.targets.length, 0);
      if (depth > 8 || count + targets.length > 8) {
        await manager.repository.patch(task.id, { handoffsPaused: true });
        throw new Error('自动交接已达到上限，请由用户确认下一步。');
      }
      const entry: HandoffReceipt = {
        id,
        instructionId: instruction.id,
        rootId,
        depth,
        targets: targets as string[],
        text,
        expected,
        references,
        parallel: args.parallel === true,
        fingerprint,
        status: 'pending',
      };
      await manager.repository.mutate(task.id, async (current) => {
        assertCurrent(current);
        return manager.repository.save(
          {
            ...current,
            handoffs: [...(current.handoffs ?? []), entry],
            revision: current.revision + 1,
            updatedAt: Date.now(),
          },
          { kind: 'state', at: Date.now() },
        );
      });
      return entry;
    },
  );
}

async function changeHandoff(
  manager: ExternalManager,
  task: ExternalTask,
  id: string,
  patch: Partial<HandoffReceipt>,
) {
  let changed = false;
  await manager.repository.mutate(task.id, async (latest) => {
    const previous = latest.handoffs?.find((one) => one.id === id);
    if (!previous || (patch.status === 'dispatching' && previous.status !== 'pending')) {
      return latest;
    }
    changed = true;
    return manager.repository.save(
      {
        ...latest,
        handoffs: (latest.handoffs ?? []).map((one) =>
          one.id === id ? { ...one, ...patch } : one,
        ),
        revision: latest.revision + 1,
        updatedAt: Date.now(),
      },
      { kind: 'state', at: Date.now() },
    );
  });
  return changed;
}

async function drainHandoffs(
  manager: ExternalManager,
  options: MessagingOptions,
  submit: ReturnType<typeof createConversationSubmitter>,
  task: ExternalTask,
  instruction: Pick<TaskInstruction, 'id'>,
  explicitResume: boolean,
) {
  const profiles = async () => (await readExternalConfig(manager.options.docs)).profiles;
  const latest = await manager.repository.get(task.id);
  if (
    latest.turns?.find((turn) => turn.id === instruction.id)?.status !== 'completed' ||
    !handoffEligible(latest, latest.cancellationVersion, explicitResume)
  ) {
    return;
  }
  for (const entry of latest.handoffs ?? []) {
    if (entry.instructionId !== instruction.id || entry.status !== 'pending') {
      continue;
    }
    if (!(await changeHandoff(manager, task, entry.id, { status: 'dispatching' }))) {
      continue;
    }
    const ids: string[] = [];
    try {
      for (const target of entry.targets) {
        if (!(await handoffAllowed(manager, task, latest.cancellationVersion, explicitResume))) {
          throw new Error('交接已暂停或取消，剩余目标未执行。');
        }
        const selectedProfile = (await profiles()).find((profile) => profile.id === target);
        const known = (await manager.repository.list(task.ownerSessionId, task.workspaceId)).some(
          (candidate) =>
            candidate.profile.id === target &&
            JSON.stringify([
              candidate.profile.provider,
              candidate.profile.command,
              candidate.profile.model,
              candidate.profile.effort,
            ]) ===
              JSON.stringify([
                selectedProfile?.provider,
                selectedProfile?.command,
                selectedProfile?.model,
                selectedProfile?.effort,
              ]) &&
            candidate.directory.project === task.directory.project &&
            candidate.origin !== 'member' &&
            candidate.delivery === 'conversation' &&
            candidate.turns?.some((turn) => turn.status === 'completed'),
        );
        const dispatched = await submit(
          {
            ownerSessionId: task.ownerSessionId,
            workspaceId: task.workspaceId,
            agent: target,
            admission: handoffAdmission(task.id, latest.cancellationVersion, explicitResume),
            project: task.directory.project,
            inputId: entry.id,
            chain: { rootId: entry.rootId, depth: entry.depth },
            text: JSON.stringify({
              instruction: entry.text,
              expected: entry.expected,
              references: entry.references,
              source: {
                agent: task.profile.name,
                taskId: task.id,
                directory: task.directory.cwd,
              },
              filePolicy: '源目录与目标目录可能不同，先核对引用，不自动合并工作树。',
            }),
          },
          async (request) => {
            if (
              !(await handoffAllowed(manager, task, latest.cancellationVersion, explicitResume))
            ) {
              return false;
            }
            const granted = known || (await options.authorize?.(request)) === true;
            return (
              granted &&
              (await handoffAllowed(manager, task, latest.cancellationVersion, explicitResume))
            );
          },
        );
        if (dispatched.status === 'cancelled' || dispatched.status === 'awaiting-authorization') {
          throw new Error('目标尚未获授权，交接没有启动。');
        }
        ids.push(dispatched.id);
      }
      await changeHandoff(manager, task, entry.id, { status: 'dispatched', taskIds: ids });
    } catch (error) {
      await changeHandoff(manager, task, entry.id, {
        status: 'failed',
        taskIds: ids,
        error: error instanceof Error ? error.message : '交接未完成。',
      });
    }
  }
}

async function handoffAllowed(
  manager: ExternalManager,
  task: ExternalTask,
  version: number | undefined,
  explicitResume: boolean,
) {
  const latest = await manager.repository.get(task.id);
  return handoffEligible(latest, version, explicitResume);
}

function handoffEligible(
  latest: ExternalTask,
  version: number | undefined,
  explicitResume: boolean,
) {
  return (
    !latest.handoffsPaused &&
    !latest.deliveryBlocked &&
    latest.cancellationVersion === version &&
    (explicitResume || (latest.status !== 'cancelled' && latest.status !== 'interrupted'))
  );
}

function handoffAdmission(
  sourceId: string,
  version: number | undefined,
  explicitResume: boolean,
): TaskAdmissionGuard {
  return {
    sourceId,
    assert(source) {
      if (!handoffEligible(source, version, explicitResume)) {
        throw new TaskAdmissionDenied('交接已暂停或取消，剩余目标未执行。');
      }
    },
  };
}
