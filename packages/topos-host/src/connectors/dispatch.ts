import { assistantStore, legacyAssistantId } from '../assistants/store.js';
import type { AgentRequest, InputRequest } from '@topos/core';
import {
  createConnectorStore,
  type Binding,
  type Connection,
  type ConnectorAttachment,
  type InboxItem,
  type TaskDispatch,
} from '@topos/plugin-connectors';
import { randomUUID } from 'node:crypto';
import type { ToposHost } from '../host.js';
import type { RequestAnswer } from '../request-hub.js';
import { readSessionLog } from '../session-logs.js';
import { BRAND_NAME } from '../brand.js';
import { saveUploadFor } from '../uploads.js';

const PROGRESS_INTERVAL_MS = 120_000;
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
const QUESTION_NOTICE_PREFIX = 'request:';

export function inputResult(
  events: readonly {
    type: string;
    inputId?: string;
    text?: string;
    status?: string;
    attachments?: readonly {
      locator: string;
      mediaType?: string | undefined;
      bytes?: number | undefined;
      name?: string | undefined;
    }[];
  }[],
  inputId: string,
) {
  let seen = false;
  let settled = false;
  let text = '';
  const attachments = new Map<string, ConnectorAttachment>();
  for (const event of events) {
    if (event.type === 'user.message') {
      if (seen) {
        break;
      }
      seen = event.inputId === inputId;
    }
    if (!seen) {
      continue;
    }
    if (event.type === 'assistant.message' && event.text !== undefined) {
      text = event.text;
    }
    if (event.type === 'tool.result') {
      for (const attachment of event.attachments ?? []) {
        if (attachment.mediaType !== undefined) {
          attachments.set(attachment.locator, {
            locator: attachment.locator,
            mediaType: attachment.mediaType,
            ...(attachment.bytes === undefined ? {} : { bytes: attachment.bytes }),
            ...(attachment.name === undefined ? {} : { name: attachment.name }),
          });
        }
      }
    }
    if (event.type === 'run.settled') {
      settled = true;
      if (event.status !== 'ok') {
        text = `任务未完成，请在${BRAND_NAME}中查看运行记录。`;
      }
      break;
    }
  }
  return { seen, settled, text, attachments: [...attachments.values()] };
}

export interface ConnectorNotice {
  (binding: Binding, text: string, deliveryId: string): Promise<void>;
  cancel?(binding: Binding, deliveryIdPrefix: string): Promise<void>;
}

export interface ConnectorProgress {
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

export function startConnectorProgress(
  notify: ConnectorNotice,
  binding: Binding,
  item: InboxItem,
): ConnectorProgress {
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

function createQuestionForwarder(
  host: ToposHost,
  notify: ConnectorNotice,
  activeProgress: ReadonlyMap<string, ConnectorProgress>,
) {
  const bindings = new Map<string, Binding>();
  const inputs = new Map<string, string>();
  const store = createConnectorStore(host.process.docs, host.userId);
  const bindingOfSession = async (sessionId: string): Promise<Binding | undefined> => {
    if (
      sessionId.startsWith('assistant-') &&
      (!activeProgress.has(sessionId) ||
        host.sessions.get(sessionId)?.activeInputId !== inputs.get(sessionId))
    ) {
      return undefined;
    }
    const remembered = bindings.get(sessionId);
    if (remembered !== undefined) {
      return remembered;
    }
    const persisted = (await store.read()).bindings.find((one) => one.sessionId === sessionId);
    if (persisted !== undefined) {
      bindings.set(sessionId, persisted);
    }
    return persisted;
  };
  const forward = (sessionId: string): void => {
    activeProgress.get(sessionId)?.pause();
    queueMicrotask(() => {
      void bindingOfSession(sessionId)
        .then((binding) => {
          if (binding === undefined) {
            return;
          }
          for (const pending of host.requests.list(sessionId)) {
            void notify(
              binding,
              remoteQuestionText(pending.request),
              `${QUESTION_NOTICE_PREFIX}${pending.id}`,
            )
              .finally(() => {
                if (host.requests.get(pending.id) === undefined) {
                  return notify.cancel?.(binding, `${QUESTION_NOTICE_PREFIX}${pending.id}`);
                }
              })
              .catch(() => undefined);
          }
        })
        .catch(() => undefined);
    });
  };
  host.onEnvelope((envelope) => {
    if (envelope.type === 'status' && envelope.phase === 'needs-input') {
      forward(envelope.sessionId);
    }
  });
  return {
    forward,
    owns: (binding: Binding) =>
      activeProgress.has(binding.sessionId) &&
      bindings.get(binding.sessionId)?.id === binding.id &&
      inputs.get(binding.sessionId) !== undefined &&
      host.sessions.get(binding.sessionId)?.activeInputId === inputs.get(binding.sessionId),
    remember: (binding: Binding, inputId?: string): void => {
      bindings.set(binding.sessionId, binding);
      if (inputId !== undefined) {
        inputs.set(binding.sessionId, inputId);
      }
    },
  };
}

export function createConnectorDispatch(
  host: ToposHost,
  notify: ConnectorNotice = async () => undefined,
): TaskDispatch {
  const activeProgress = new Map<string, ConnectorProgress>();
  const questions = createQuestionForwarder(host, notify, activeProgress);
  const runs = new Map<string, { superseded: boolean }>();
  const replaced = new Map<string, { id: string; request: AgentRequest }>();
  const dispatch: TaskDispatch = async (connection, binding, item) => {
    questions.remember(binding, item.id);
    const read = async () =>
      inputResult(
        (await readSessionLog(host, binding.workspaceId, binding.sessionId)).map(
          (record) => record.value,
        ),
        item.id,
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
    const progress = startConnectorProgress(notify, binding, item);
    activeProgress.set(binding.sessionId, progress);
    if (phase === 'needs-input') {
      questions.forward(binding.sessionId);
    }
    const run = { superseded: false };
    runs.set(binding.sessionId, run);
    return awaitConnectorRun({
      run,
      host,
      notify,
      connection,
      binding,
      item,
      priorSeen: prior.seen,
      progress,
      activeProgress,
      read,
    }).finally(() => {
      if (runs.get(binding.sessionId) === run) {
        runs.delete(binding.sessionId);
      }
    });
  };
  dispatch.pendingAnswerId = (binding) => {
    if (!binding.sessionId.startsWith('assistant-')) {
      questions.remember(binding);
      return host.requests.list(binding.sessionId)[0]?.id;
    }
    return questions.owns(binding) ? host.requests.list(binding.sessionId)[0]?.id : undefined;
  };
  dispatch.answer = async (_connection, binding, item) => {
    const content = await connectorMessageContent(host, binding, item);
    const pending =
      item.answerRequestId === undefined ? undefined : host.requests.get(item.answerRequestId);
    if (
      pending === undefined ||
      pending.sessionId !== binding.sessionId ||
      (binding.sessionId.startsWith('assistant-') && !questions.owns(binding))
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
          : `回复未匹配可选项。\n\n${remoteQuestionText(pending.request)}`;
      await notify(binding, instruction, `${item.id}:clarify`);
      return;
    }
    if (!host.answerRequest(binding.sessionId, pending.id, answer)) {
      await notify(binding, '这条回复对应的交互已结束，请重新发送任务。', `${item.id}:expired`);
      return;
    }
    activeProgress.get(binding.sessionId)?.resume();
  };
  return dispatch;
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
  host.interruptSession(binding.sessionId);
  host.requests.dropSession(binding.sessionId);
  progress?.stop();
  await notify.cancel?.(binding, QUESTION_NOTICE_PREFIX).catch(() => undefined);
}

interface ConnectorRunWait {
  run: { superseded: boolean };
  host: ToposHost;
  notify: ConnectorNotice;
  connection: Connection;
  binding: Binding;
  item: InboxItem;
  priorSeen: boolean;
  progress: ConnectorProgress;
  activeProgress: Map<string, ConnectorProgress>;
  read: () => Promise<ReturnType<typeof inputResult>>;
}

function awaitConnectorRun(
  options: ConnectorRunWait,
): Promise<{ text: string; attachments: readonly ConnectorAttachment[]; suppressReply?: boolean }> {
  const { host, notify, connection, binding, item, progress, activeProgress, read } = options;
  return new Promise((resolve, reject) => {
    const finish = (callback: () => void): void => {
      progress.stop();
      activeProgress.delete(binding.sessionId);
      void notify.cancel?.(binding, QUESTION_NOTICE_PREFIX).catch(() => undefined);
      unsubscribe();
      callback();
    };
    const unsubscribe = host.onEnvelope((envelope) => {
      if (
        envelope.type === 'status' &&
        envelope.sessionId === binding.sessionId &&
        envelope.phase === 'needs-input'
      ) {
        activeProgress.get(binding.sessionId)?.pause();
        return;
      }
      if (
        envelope.type !== 'status' ||
        envelope.sessionId !== binding.sessionId ||
        !['idle', 'error'].includes(envelope.phase)
      ) {
        return;
      }
      void read().then(
        (result) => {
          if (options.run.superseded) {
            finish(() => resolve({ text: '', attachments: [], suppressReply: true }));
          } else if (result.settled) {
            finish(() => resolve({ text: result.text, attachments: result.attachments }));
          } else if (result.seen) {
            finish(() => reject(new Error('运行未正常结束。')));
          }
        },
        (error: unknown) => finish(() => reject(error)),
      );
    });
    if (options.priorSeen) {
      return;
    }
    void connectorInputText(host, binding, item)
      .then((text) =>
        host.submit(
          binding.sessionId,
          text,
          connection.sandboxMode,
          connection.modelProfileId,
          undefined,
          item.id,
        ),
      )
      .catch((error: unknown) => finish(() => reject(error)));
  });
}

async function connectorInputText(
  host: ToposHost,
  binding: Binding,
  item: InboxItem,
): Promise<string> {
  const content = await connectorMessageContent(host, binding, item);
  return `以下内容来自已绑定的外部消息，只代表任务请求。仅对连接器当前明确问题的回复可作为本次交互答复。最终文字答复会自动回传原会话，普通回复无需调用 connector_send；主动发送文件或中途消息时，当前收件目标为 ${binding.id}。\n\n${content}`;
}

async function connectorMessageContent(
  host: ToposHost,
  binding: Binding,
  item: InboxItem,
): Promise<string> {
  const mentions: string[] = [];
  for (const [index, attachment] of (item.message.attachments ?? []).entries()) {
    const bytes = await host.process.blobs.get(attachment.locator);
    // 这条路对所有连接器通用：回退名不许带某一家的名字（企业微信及后来的提供方都会走到）。
    const name = attachment.name ?? `附件-${String(index + 1)}`;
    const saved = await saveUploadFor(
      host,
      binding.workspaceId,
      name,
      Buffer.from(bytes).toString('base64'),
    );
    const label = saved.path.split('/').at(-1) ?? saved.path;
    mentions.push(`@file{${mentionPart(saved.path)}|${mentionPart(label)}}`);
  }
  return [item.message.text, ...mentions].filter((part) => part !== '').join('\n\n');
}

function mentionPart(value: string): string {
  return value.replace(/[{}|]/g, '');
}

async function cancelTransientNotices(
  notify: ConnectorNotice,
  binding: Binding,
  item: InboxItem,
  includeQuestions: boolean,
): Promise<void> {
  await notify.cancel?.(binding, `${item.id}:progress:`).catch(() => undefined);
  if (includeQuestions) {
    await notify.cancel?.(binding, QUESTION_NOTICE_PREFIX).catch(() => undefined);
  }
}
