import type { AgentRequest, InputRequest } from '@topos/core';
import type { Binding, InboxItem, TaskDispatch } from '@topos/plugin-assistant-channels';
import type { ToposHost } from '../host.js';
import type { RequestAnswer } from '../request-hub.js';
import { USER_STOP_REASON } from '../session-table.js';
import type { ConnectorNotice, ConnectorProgress } from './dispatch.js';

/*
 * **提问通知的键空间**。入队与取消必须共用它。
 *
 * 这里一度是两套：入队按 `request:<请求号>`，取消按 `<收件项号>:request:`——收件项号
 * 是 sha256 十六进制，两个前缀永远匹配不上，于是那条取消是空操作，运行结束之后仍会
 * 有一条"任务需要你补充信息"投到用户的外部会话里。
 *
 * 取消按 binding 生效（见 `ConnectorEngine.cancelDeliveries`），而一个 binding 对应
 * 一个会话，同一时刻至多一件收件项在跑——所以这个前缀里**不该**再带收件项号：带上
 * 之后，daemon 重启前遗留的提问通知反而清不掉。
 */
export const QUESTION_NOTICE_PREFIX = 'request:';

interface RemoteAnswerOptions {
  host: ToposHost;
  notify: ConnectorNotice;
  activeProgress: Map<string, ConnectorProgress>;
  runs: Map<string, { superseded: boolean }>;
  owns(binding: Binding): boolean;
  messageContent(host: ToposHost, binding: Binding, item: InboxItem): Promise<string>;
  questionText(request: AgentRequest): string;
}
export function createRemoteAnswer(
  options: RemoteAnswerOptions,
): NonNullable<TaskDispatch['answer']> {
  const { host, notify, activeProgress, runs, owns, messageContent, questionText } = options;
  const replaced = new Map<string, { id: string; request: AgentRequest }>();
  return async (connection, binding, item) => {
    const content = await messageContent(host, binding, item);
    const pending =
      item.answerRequestId === undefined ? undefined : host.requests.get(item.answerRequestId);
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
      await cancelPendingTask(host, notify, binding, run, progress);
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
    if (!host.answerRequest(binding.sessionId, pending.id, answer)) {
      await notify(binding, '这条回复对应的交互已结束，请重新发送任务。', `${item.id}:expired`);
      return;
    }
    activeProgress.get(binding.sessionId)?.resume();
  };
}

function inputAnswer(request: InputRequest, text: string): RequestAnswer | undefined {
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

function answerOf(request: AgentRequest, text: string): RequestAnswer | undefined {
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
  host: ToposHost,
  notify: ConnectorNotice,
  binding: Binding,
  run: { superseded: boolean } | undefined,
  progress: ConnectorProgress | undefined,
): Promise<void> {
  if (run !== undefined) {
    run.superseded = true;
  }
  host.abortCurrentRun(binding.sessionId, USER_STOP_REASON);
  host.requests.dropSession(binding.sessionId);
  progress?.stop();
  await notify.cancel?.(binding, QUESTION_NOTICE_PREFIX).catch(() => undefined);
}
