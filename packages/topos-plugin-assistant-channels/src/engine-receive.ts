import { setTimeout as delay } from 'node:timers/promises';
import { ConnectorAuthenticationError } from './outbox.js';
import { updateConnectionHealth } from './engine-state.js';
import type { Connection, ConnectorAdapter, ConnectorStore } from './types.js';
import type { InboundMessage } from './inbox.js';
interface PollPort {
  store: ConnectorStore;
  signal: AbortSignal;
  adapter(provider: string): ConnectorAdapter;
  ingest(id: string, messages: InboundMessage[], cursor: string): Promise<void>;
}
export async function pollConnection(
  port: PollPort,
  connection: Connection,
  controller: AbortController,
): Promise<void> {
  while (!controller.signal.aborted && !port.signal.aborted) {
    try {
      const current = (await port.store.read()).connections.find((one) => one.id === connection.id);
      if (
        current === undefined ||
        current.suspended === true ||
        !current.receive ||
        current.revision !== connection.revision
      ) {
        return;
      }
      const credential = await port.store.readSecret(connection.id);
      if (credential === undefined) {
        return;
      }
      const batch = await port
        .adapter(connection.provider)
        .receive(
          credential,
          (await port.store.read()).cursors[connection.id] ?? '',
          controller.signal,
        );
      const live = (await port.store.read()).connections.find((one) => one.id === connection.id);
      if (controller.signal.aborted || live?.revision !== connection.revision) {
        return;
      }
      await port.ingest(connection.id, batch.messages, batch.cursor);
      await updateConnectionHealth(port.store, connection.id, 'ready');
    } catch (error) {
      if (controller.signal.aborted || port.signal.aborted) {
        return;
      }
      if (ConnectorAuthenticationError.is(error)) {
        await updateConnectionHealth(port.store, connection.id, 'auth-required');
        return;
      }
      await updateConnectionHealth(port.store, connection.id, 'offline');
      try {
        await delay(5000, undefined, { signal: controller.signal });
      } catch {
        return;
      }
    }
  }
}
