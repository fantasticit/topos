import type {
  AgentRequest,
  ApprovalDecision,
  InputOutcome,
  InputRequest,
} from '@topos/plugin-node-api';

import type { Binding, InboxItem, TaskDispatch } from './types.js';

export const QUESTION_NOTICE_PREFIX = 'request:';

export type RemoteInteractionAnswer =
  | {
      readonly type: 'permission';
      readonly decision: ApprovalDecision;
      readonly candidateId?: string;
      readonly approvalScope?: 'workspace';
    }
  | {
      readonly type: 'input';
      readonly outcome: InputOutcome;
      readonly value?: string;
      readonly choiceId?: string;
    };

export interface RemoteInteractionPort {
  pending(
    id: string,
  ):
    { readonly id: string; readonly sessionId: string; readonly request: AgentRequest } | undefined;
  answer(sessionId: string, id: string, answer: RemoteInteractionAnswer): boolean;
  /** 取消当前运行与挂起请求；宿主自己的排队输入不属于此端口。 */
  cancel(sessionId: string): void;
}

export interface RemoteInteractionNotice {
  (binding: Binding, text: string, deliveryId: string): Promise<void>;
  cancel?(binding: Binding, deliveryIdPrefix: string): Promise<void>;
}

export interface RemoteInteractionProgress {
  stop(): void;
  pause(): void;
  resume(): void;
}

interface RemoteAnswerOptions {
  readonly port: RemoteInteractionPort;
  readonly notify: RemoteInteractionNotice;
  readonly activeProgress: Map<string, RemoteInteractionProgress>;
  readonly runs: Map<string, { superseded: boolean }>;
  owns(binding: Binding): boolean;
  messageContent(binding: Binding, item: InboxItem): Promise<string>;
  questionText(request: AgentRequest): string;
}

export function createRemoteAnswer(
  options: RemoteAnswerOptions,
): NonNullable<TaskDispatch['answer']> {
  const { port, notify, activeProgress, runs, owns, messageContent, questionText } = options;
  const replaced = new Map<string, { id: string; request: AgentRequest }>();
  return async (connection, binding, item) => {
    const content = await messageContent(binding, item);
    const pending =
      item.answerRequestId === undefined ? undefined : port.pending(item.answerRequestId);
    if (
      pending === undefined ||
      pending.sessionId !== binding.sessionId ||
      (connection.targetSessionId === binding.sessionId && !owns(binding))
    ) {
      const previous = replaced.get(binding.sessionId);
      if (
        previous !== undefined &&
        previous.id === item.answerRequestId &&
        isNewTask(previous.request, content)
      ) {
        return 'task';
      }
      await notify(binding, '这条回复对应的交互已结束，请重新发送任务。', `${item.id}:expired`);
      return;
    }
    const answer = answerOf(pending.request, content);
    if (isNewTask(pending.request, content)) {
      replaced.set(binding.sessionId, { id: pending.id, request: pending.request });
      const run = runs.get(binding.sessionId);
      const progress = activeProgress.get(binding.sessionId);
      await cancelPendingTask(port, notify, binding, run, progress);
      return 'task';
    }
    if (answer === undefined) {
      const instruction =
        pending.request.type === 'permission'
          ? '请明确回复“同意”或“拒绝”，任务会在收到后继续。'
          : `回复未匹配可选项。\n\n${questionText(pending.request)}`;
      await notify(binding, instruction, `${item.id}:clarify`);
      return;
    }
    if (!port.answer(binding.sessionId, pending.id, answer)) {
      await notify(binding, '这条回复对应的交互已结束，请重新发送任务。', `${item.id}:expired`);
      return;
    }
    activeProgress.get(binding.sessionId)?.resume();
  };
}

function inputAnswer(request: InputRequest, text: string): RemoteInteractionAnswer | undefined {
  const choices = request.choices ?? [];
  if (choices.length === 0) {
    return { type: 'input', outcome: 'answered', value: text };
  }
  const numeric = /^\d+$/.test(text) ? choices[Number(text) - 1] : undefined;
  const alias =
    text === '同意' || text === '拒绝'
      ? choices.find((one) => one.label.includes(text))
      : undefined;
  const choice = numeric ?? alias ?? choices.find((one) => one.id === text || one.label === text);
  if (choice !== undefined) {
    return { type: 'input', outcome: 'answered', value: choice.label, choiceId: choice.id };
  }
  return request.allowCustom === false
    ? undefined
    : { type: 'input', outcome: 'answered', value: text };
}

function answerOf(request: AgentRequest, text: string): RemoteInteractionAnswer | undefined {
  const value = text.trim();
  if (request.type === 'input') {
    return inputAnswer(request, value);
  }
  if (request.type === 'permission') {
    if (value === '同意') {
      return { type: 'permission', decision: 'allowed-once' };
    }
    if (value === '拒绝') {
      return { type: 'permission', decision: 'rejected' };
    }
    return undefined;
  }
  return { type: 'input', outcome: 'answered', value };
}

function isNewTask(request: AgentRequest, content: string): boolean {
  return (
    /^(新任务|新对话)[：:\s]/u.test(content.trim()) ||
    (answerOf(request, content) === undefined && /[\p{L}]/u.test(content))
  );
}

async function cancelPendingTask(
  port: RemoteInteractionPort,
  notify: RemoteInteractionNotice,
  binding: Binding,
  run: { superseded: boolean } | undefined,
  progress: RemoteInteractionProgress | undefined,
): Promise<void> {
  if (run !== undefined) {
    run.superseded = true;
  }
  port.cancel(binding.sessionId);
  progress?.stop();
  await notify.cancel?.(binding, QUESTION_NOTICE_PREFIX).catch(() => undefined);
}
