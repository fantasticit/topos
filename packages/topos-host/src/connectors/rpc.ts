import {
  assistantStore,
  CONNECTOR_CONTROL_METHODS,
  handleConnectorControl,
} from '@topos/plugin-assistant-channels';

import type { ToposHost } from '../host.js';
import { connectorManagerFor, connectorServicesEnabled } from './wiring.js';

export const CONNECTOR_METHODS = CONNECTOR_CONTROL_METHODS;

export function handleConnector(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const manager = connectorManagerFor(host);
  return handleConnectorControl(
    {
      manager: {
        list: () => manager.list(),
        begin: (provider, credential, connectionId) =>
          manager.begin(provider, credential, connectionId),
        poll: (id, code) => manager.poll(id, code),
        cancel: (id) => manager.cancel(id),
        configure: (id, draft, revision) => manager.configure(id, draft, revision),
        update: (id, revision, patch) => manager.update(id, revision, patch),
        remove: (id, revision) => manager.remove(id, revision),
        retry: (id, confirmed) => manager.retry(id, confirmed),
        queueDelivery: (bindingId, text, deliveryId) =>
          manager.engine.queueDelivery(bindingId, text, deliveryId),
        flush: () => manager.engine.flush(),
      },
      assistants: assistantStore(host.process.docs, host.userId),
      servicesEnabled: () => connectorServicesEnabled(host),
      listWorkspaces: () => host.listWorkspaces(),
      requireWorkspace: async (workspaceId) => {
        await host.workspaceOf(workspaceId);
      },
      requireModel: async (modelProfileId) => {
        await host.requireModel(modelProfileId);
      },
    },
    method,
    params,
  );
}
