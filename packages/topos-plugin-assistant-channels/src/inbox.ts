import type { ConnectorAttachment } from './types.js';

export interface InboundMessage {
  id: string;
  sender: string;
  conversation: string;
  text: string;
  attachments?: readonly ConnectorAttachment[];
  /**
   * 不是对方说的话，而是通道替对方交代的一句（例如附件没有下载成功）。与 `text`
   * 分开存，物化时另起一段，模型才分得清哪句出自对方、哪句出自系统。
   */
  systemNote?: string;
  group: boolean;
  mentioned?: boolean;
  context?: string;
  receivedAt?: number;
}

export function acceptMessage(
  connection: {
    receive: boolean;
    allowedSenders: readonly string[];
    allowedGroups: readonly string[];
  },
  message: InboundMessage,
  seen: readonly string[],
): boolean {
  if (!connection.receive || seen.includes(message.id)) {
    return false;
  }
  const senderAllowed =
    connection.allowedSenders.length === 0 || connection.allowedSenders.includes(message.sender);
  const groupAllowed =
    !message.group ||
    connection.allowedGroups.length === 0 ||
    (message.mentioned === true && connection.allowedGroups.includes(message.conversation));
  if (!senderAllowed || !groupAllowed) {
    return false;
  }
  const hasContent =
    message.text.trim().length > 0 ||
    (message.attachments?.length ?? 0) > 0 ||
    (message.systemNote?.trim().length ?? 0) > 0;
  return hasContent && new TextEncoder().encode(message.text).length <= 32_768;
}
