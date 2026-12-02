import { splitText } from './outbox.js';
import { identityOf } from './identity.js';
import { listAllows } from './message-source-policy.js';
import type {
  Binding,
  Connection,
  ConnectorAttachment,
  ConnectorState,
  Delivery,
} from './types.js';
import type { InboundMessage } from './inbox.js';

export function allowedTarget(connection: Connection, binding: Binding): boolean {
  if (
    connection.requireAllowlist === true &&
    (connection.allowedSenders.length === 0 ||
      (binding.group && connection.allowedGroups.length === 0))
  ) {
    return false;
  }
  const senderAllowed = listAllows(connection.allowedSenders, binding.sender);
  const groupAllowed = !binding.group || listAllows(connection.allowedGroups, binding.conversation);
  return senderAllowed && groupAllowed;
}

export function bindingOf(
  state: ConnectorState,
  connection: Connection,
  message: InboundMessage,
): Binding {
  const id = identityOf(
    connection.id,
    connection.workspaceId,
    message.conversation,
    message.sender,
    ...(connection.targetSessionId === undefined ? [] : [connection.targetSessionId]),
  );
  let binding = state.bindings.find((one) => one.id === id);
  if (binding === undefined) {
    binding = {
      id,
      connectionId: connection.id,
      workspaceId: connection.workspaceId,
      sessionId: connection.targetSessionId ?? connectorSessionId(id),
      conversation: message.conversation,
      sender: message.sender,
      group: message.group,
    };
    state.bindings.push(binding);
  }
  return binding;
}

export function deliveryOf(
  connection: Connection,
  bindingId: string,
  text: string,
  id: string,
  limit: number,
  attachments?: readonly ConnectorAttachment[],
): Delivery {
  return {
    id,
    connectionId: connection.id,
    bindingId,
    text,
    parts: text === '' ? [''] : splitText(text, limit),
    ...(attachments === undefined || attachments.length === 0 ? {} : { attachments }),
    acceptedParts: 0,
    attempts: 0,
    nextAttemptAt: 0,
    state: connection.send ? 'pending' : 'paused',
    createdAt: Date.now(),
  };
}

/** 一条投递最多带多少个文件。收件端把它们展成独立消息，多了就是刷屏。 */
export const MAX_DELIVERY_ATTACHMENTS = 10;

/**
 * 把一批附件收拾成**可以直接排进投递**的那一份：丢掉不合法的，截到上限，并说清截掉了几个。
 *
 * 工具调用产出的附件数量是不设防的（一次跑几十个媒体文件很常见），而
 * {@link validAttachments} 那条判定是给"调用方自己给的一批"用的——超了就该报错。
 * 任务结果这条路上没有调用方可报，只能截，但**必须让用户知道截了**。
 */
/**
 * 任务结果排进投递之前的成形：附件截到上限，正文交代清楚截掉了几个。
 *
 * 截了不说的话，用户只会看到结果里少了几个附件，而没有任何一处说得出为什么。
 */
export function deliveryPayloadOf(
  text: string,
  attachments: readonly ConnectorAttachment[] | undefined,
): { text: string; attachments: readonly ConnectorAttachment[] } {
  const usable = deliverableAttachments(attachments);
  const body = text || '任务已结束，请在桌面端查看结果。';
  return {
    text:
      usable.dropped === 0
        ? body
        : `${body}\n\n另有 ${String(usable.dropped)} 个文件未随本次消息发送，请在桌面端查看完整结果。`,
    attachments: usable.attachments,
  };
}

function deliverableAttachments(attachments: readonly ConnectorAttachment[] | undefined): {
  attachments: readonly ConnectorAttachment[];
  dropped: number;
} {
  const usable = (attachments ?? []).filter(
    (attachment) =>
      attachment.locator !== '' &&
      attachment.mediaType !== '' &&
      (attachment.name === undefined || attachment.name.length <= 255),
  );
  const kept = usable.slice(0, MAX_DELIVERY_ATTACHMENTS);
  // 没发出去的**全部**算进来，包括压根不合法的那些——用户看到的是"少了几个"，
  // 而不是"因为哪一条规矩少的"。
  return { attachments: kept, dropped: (attachments?.length ?? 0) - kept.length };
}

/** 调用方给的这一条能不能排进发件箱：非空、不超字节上限、附件那一批合法且不超个数。 */
export function sendableMessage(
  text: string,
  attachments: readonly ConnectorAttachment[] | undefined,
): boolean {
  return (
    (text.trim() !== '' || (attachments?.length ?? 0) > 0) &&
    new TextEncoder().encode(text).length <= 1_048_576 &&
    validAttachments(attachments)
  );
}

function validAttachments(attachments: readonly ConnectorAttachment[] | undefined): boolean {
  return (
    attachments === undefined ||
    (attachments.length <= MAX_DELIVERY_ATTACHMENTS &&
      attachments.every(
        (attachment) =>
          attachment.locator !== '' &&
          attachment.mediaType !== '' &&
          (attachment.name === undefined || attachment.name.length <= 255),
      ))
  );
}

/**
 * 连接器来源会话的标识。
 *
 * **这是个跨包的约定**：桌面界面靠这个前缀认出"这条会话是外部消息带进来的"。
 * 构造点收在这里，是为了让那一侧改起来有个可以引用的出处。
 */
export function connectorSessionId(bindingId: string): string {
  return `connector-${bindingId}`;
}

/** 同一任务会话按入站顺序执行，停用的来源不阻塞其他可用来源。 */
export function pendingForSession(state: ConnectorState, sessionId: string) {
  return state.inbox.find((one) => {
    if (one.purpose === 'answer' || !['pending', 'running'].includes(one.state)) {
      return false;
    }
    const binding = state.bindings.find(
      (candidate) => candidate.id === one.bindingId && candidate.sessionId === sessionId,
    );
    const connection = state.connections.find(
      (candidate) => candidate.id === binding?.connectionId,
    );
    return (
      binding !== undefined &&
      connection !== undefined &&
      connection.suspended !== true &&
      connection.receive &&
      allowedTarget(connection, binding)
    );
  });
}
