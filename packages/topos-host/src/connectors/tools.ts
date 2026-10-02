import type { InputResponder, Tool } from '@topos/core';
import { createOutboundTools } from '@topos/plugin-assistant-channels';

import type { ToposHost } from '../host.js';
import { connectorAttachments } from './files.js';
import { connectorManagerFor } from './wiring.js';

export function connectorTools(
  host: ToposHost,
  workspaceId: string,
  ask: InputResponder,
  signal: AbortSignal,
  sessionId?: string,
): Promise<readonly Tool[]> {
  const manager = connectorManagerFor(host);
  return createOutboundTools({
    workspaceId,
    sessionId,
    ask,
    signal,
    port: {
      list: () => manager.list(),
      attachments: (targetWorkspaceId, refs, supported) =>
        connectorAttachments(host, targetWorkspaceId, refs, supported),
      queueDelivery: (bindingId, text, deliveryId, attachments) =>
        manager.engine.queueDelivery(bindingId, text, deliveryId, attachments),
      flush: () => manager.engine.flush(),
    },
  });
}
