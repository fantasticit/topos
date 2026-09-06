import { splitText } from './outbox.js';
import { identityOf } from './identity.js';
import type {
  Binding,
  Connection,
  ConnectorAttachment,
  ConnectorState,
  Delivery,
} from './types.js';
import type { InboundMessage } from './inbox.js';

export function allowedTarget(connection: Connection, binding: Binding): boolean {
  return (
    connection.allowedSenders.includes(binding.sender) &&
    (!binding.group || connection.allowedGroups.includes(binding.conversation))
  );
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
  );
  let binding = state.bindings.find((one) => one.id === id);
  if (binding === undefined) {
    binding = {
      id,
      connectionId: connection.id,
      workspaceId: connection.workspaceId,
      sessionId: `connector-${id}`,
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

export function validAttachments(attachments: readonly ConnectorAttachment[] | undefined): boolean {
  return (
    attachments === undefined ||
    (attachments.length <= 10 &&
      attachments.every(
        (attachment) =>
          attachment.locator !== '' &&
          attachment.mediaType !== '' &&
          (attachment.name === undefined || attachment.name.length <= 255),
      ))
  );
}
