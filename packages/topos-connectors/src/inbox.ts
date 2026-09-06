import type { ConnectorAttachment } from './types.js';

export interface InboundMessage {
  id: string;
  sender: string;
  conversation: string;
  text: string;
  attachments?: readonly ConnectorAttachment[];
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
  return (
    connection.receive &&
    connection.allowedSenders.includes(message.sender) &&
    (!message.group ||
      (message.mentioned === true && connection.allowedGroups.includes(message.conversation))) &&
    !seen.includes(message.id) &&
    (message.text.trim().length > 0 || (message.attachments?.length ?? 0) > 0) &&
    new TextEncoder().encode(message.text).length <= 32_768
  );
}
