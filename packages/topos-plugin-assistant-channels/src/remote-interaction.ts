import type {
  AgentRequest,
  ApprovalDecision,
  InputOutcome,
  InputRequest,
} from '@topos/plugin-node-api';
import { randomUUID } from 'node:crypto';

import type { Binding, InboxItem, TaskDispatch } from './types.js';

export const QUESTION_NOTICE_PREFIX = 'request:';
const PROGRESS_INTERVAL_MS = 120_000;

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

export function remoteQuestionText(request: AgentRequest): string {
  if (request.type === 'input') {
    const choices = request.choices?.map(
      (choice, index) => `${String(index + 1)}. ${choice.label}`,
    );
    const instruction =
      choices === undefined || choices.length === 0
        ? '请直接回复答案，任务会在收到后继续。'
        : `请回复序号或选项文字${request.allowCustom === false ? '。' : '，也可以直接填写答案。'}`;
    return [`任务需要你补充信息：\n${request.prompt}`, choices?.join('\n'), instruction]
      .filter((one) => one !== undefined && one !== '')
      .join('\n\n');
  }
  if (request.type === 'permission') {
    return `任务需要你确认本次操作：\n${permissionText(request)}\n\n请回复“同意”或“拒绝”。本次同意只对当前操作生效。`;
  }
  return '任务需要你补充信息。请直接回复，任务会在收到后继续。';
}

export function startRemoteProgress(
  notify: RemoteInteractionNotice,
  binding: Binding,
  item: InboxItem,
): RemoteInteractionProgress {
  const startedAt = Date.now();
  const generation = randomUUID();
  let index = 0;
  let active = true;
  let paused = false;
  const timer = setInterval(() => {
    if (!active || paused) {
      return;
    }
    index += 1;
    const minutes = Math.max(1, Math.round((Date.now() - startedAt) / 60_000));
    const sending = notify(
      binding,
      `任务仍在处理中，已运行约 ${String(minutes)} 分钟。完成后会自动回复。`,
      `${item.id}:progress:${generation}:${String(index)}`,
    ).catch(() => undefined);
    void sending.finally(() => {
      if (!active) {
        void notify.cancel?.(binding, `${item.id}:progress:`).catch(() => undefined);
      }
    });
  }, PROGRESS_INTERVAL_MS);
  timer.unref();
  return {
    pause: () => {
      paused = true;
    },
    resume: () => {
      paused = false;
    },
    stop: () => {
      active = false;
      clearInterval(timer);
      void notify.cancel?.(binding, `${item.id}:progress:`).catch(() => undefined);
    },
  };
}

function permissionText(request: Extract<AgentRequest, { type: 'permission' }>): string {
  const violation = request.violation;
  switch (violation.kind) {
    case 'path.outside':
      return `${violation.access === 'write' ? '写入' : '读取'}工作区外路径：${violation.path}`;
    case 'path.changed':
      return `访问目标已变更：${violation.approvedPath} → ${violation.currentPath}`;
    case 'command.exact':
      return `执行命令（${violation.shell}，目录 ${violation.cwd}）：\n${violation.command}`;
    case 'tool.side-effect':
      return `调用具有副作用的工具：${violation.tool}`;
    case 'tool.unknown-side-effect':
      return `调用未声明安全范围的工具：${violation.tool}`;
    case 'network.egress':
      return `访问网络地址：${violation.host}${violation.port === undefined ? '' : `:${String(violation.port)}`}`;
    case 'delete.bulk':
      return `批量删除 ${String(violation.count)} 个项目`;
    case 'host.tool':
      return `调用本机能力：${violation.tool}`;
    case 'quota':
      return `超出本次${violation.resource}额度（当前上限 ${String(violation.limit)}，请求 ${String(violation.requested)}）`;
  }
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
