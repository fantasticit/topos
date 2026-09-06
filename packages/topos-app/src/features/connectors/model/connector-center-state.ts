import {
  type Connection,
  type ConnectorListing,
} from '@/features/connectors/model/connector-types.js';

export function connectorCardAction(connectionCount: number, attention: boolean): string {
  if (connectionCount === 0) {
    return '连接';
  }
  return attention ? '处理' : '管理';
}

export function connectorNeedsAttention(
  connections: readonly Connection[],
  deliveries: readonly ConnectorListing['deliveries'][number][],
): boolean {
  const ids = new Set(connections.map((one) => one.id));
  return (
    connections.some((one) => one.health !== 'ready' || !one.receive || !one.send) ||
    deliveries.some(
      (one) =>
        ids.has(one.connectionId) &&
        ['failed', 'uncertain', 'waiting-user', 'paused'].includes(one.state),
    )
  );
}
