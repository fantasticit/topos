import type { Connection, ConnectorStore, Delivery } from './types.js';

export async function updateConnectionHealth(
  store: ConnectorStore,
  id: string,
  health: Connection['health'],
): Promise<void> {
  await store.update((state) => {
    const connection = state.connections.find((item) => item.id === id);
    if (connection !== undefined) {
      connection.health = health;
    }
  });
}

export async function updateDelivery(
  store: ConnectorStore,
  id: string,
  change: (one: Delivery) => void,
): Promise<void> {
  await store.update((state) => {
    const delivery = state.deliveries.find((item) => item.id === id);
    if (delivery !== undefined) {
      change(delivery);
    }
  });
}

export function interruptedDeliveryState(connection: Connection | undefined): Delivery['state'] {
  if (connection?.suspended === true) {
    return 'pending';
  }
  return connection === undefined ? 'cancelled' : 'paused';
}
