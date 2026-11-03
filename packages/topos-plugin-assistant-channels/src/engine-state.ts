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

/** 重启后重排未完成的输入与发送，避免重复提交。 */
export async function recoverInterruptedWork(store: ConnectorStore): Promise<void> {
  await store.update((state) => {
    for (const item of state.inbox) {
      if (item.purpose === 'answer' && item.state === 'running') {
        item.state = 'pending';
      }
    }
    for (const one of state.deliveries) {
      if (one.state === 'sending') {
        one.state = 'uncertain';
      }
    }
  });
}
