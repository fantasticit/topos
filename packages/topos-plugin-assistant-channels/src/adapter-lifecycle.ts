import type { ConnectorAdapter, ConnectorStore } from './types.js';

export function checkedAdapters(
  adapters: readonly ConnectorAdapter[],
): readonly ConnectorAdapter[] {
  const ids = new Set<string>();
  for (const adapter of adapters) {
    const id = adapter.definition.id;
    if (id.trim() === '' || ids.has(id)) {
      throw new Error(`连接器提供方标识无效或重复：${id || '（空）'}。`);
    }
    ids.add(id);
  }
  return Object.freeze([...adapters]);
}

/** 释放已退出注册表的渠道，并把持久状态切到可恢复而不会继续投递的状态。 */
export async function retireAdapters(
  store: ConnectorStore,
  previousAdapters: readonly ConnectorAdapter[],
  nextAdapters: readonly ConnectorAdapter[],
  interrupt: (connectionId: string) => void,
): Promise<void> {
  const previous = new Map(previousAdapters.map((one) => [one.definition.id, one]));
  const nextById = new Map(nextAdapters.map((one) => [one.definition.id, one]));
  const available = new Set(nextById.keys());
  const replaced = new Set(
    [...previous.keys()].filter((id) => nextById.has(id) && previous.get(id) !== nextById.get(id)),
  );
  const removed = new Set([...previous.keys()].filter((id) => !available.has(id)));
  const added = new Set(available);
  for (const id of previous.keys()) {
    added.delete(id);
  }
  const snapshot = await store.read();
  for (const connection of snapshot.connections) {
    if (!removed.has(connection.provider) && !replaced.has(connection.provider)) {
      continue;
    }
    interrupt(connection.id);
    const credential = await store.readSecret(connection.id);
    if (credential !== undefined) {
      try {
        previous.get(connection.provider)?.close?.(credential);
      } catch {
        // 插件已经退出注册面，清理失败不能把它重新接回来。
      }
    }
  }
  await store.update((state) => {
    for (const connection of state.connections) {
      if (removed.has(connection.provider)) {
        connection.health = 'configuration-required';
      } else if (added.has(connection.provider) && connection.health === 'configuration-required') {
        connection.health = 'offline';
      }
    }
    for (const delivery of state.deliveries) {
      const connection = state.connections.find((one) => one.id === delivery.connectionId);
      if (connection === undefined || !removed.has(connection.provider)) {
        continue;
      }
      if (delivery.state === 'pending') {
        delivery.state = 'paused';
      } else if (delivery.state === 'sending') {
        delivery.state = 'uncertain';
      }
    }
  });
}

export function requireAdapter(
  adapters: readonly ConnectorAdapter[],
  provider: string,
): ConnectorAdapter {
  const adapter = adapters.find((one) => one.definition.id === provider);
  if (adapter === undefined) {
    throw new Error('此连接器当前不可用。');
  }
  return adapter;
}
