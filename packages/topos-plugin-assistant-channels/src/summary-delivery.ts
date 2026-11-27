import type { ConnectorStore, Delivery } from './types.js';
import { updateDelivery } from './engine-state.js';

export async function allowSummaryDelivery(
  store: ConnectorStore,
  delivery: Delivery,
  allowed?: (delivery: Delivery) => Promise<boolean>,
): Promise<boolean> {
  if (delivery.summary === undefined) {
    return true;
  }
  if (allowed === undefined) {
    return false;
  }
  if (await allowed(delivery)) {
    return true;
  }
  await updateDelivery(store, delivery.id, (one) => {
    one.state = 'cancelled';
  });
  return false;
}
