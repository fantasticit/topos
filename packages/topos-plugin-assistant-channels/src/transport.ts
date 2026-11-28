export { createDurableInbox } from './durable-inbox.js';
export { channelJson, confirmedAuth } from './channel-http.js';
export { openChannelSocket, type ChannelSocketFactory } from './channel-socket.js';
export { DeliveryError, ConnectorAuthenticationError } from './outbox.js';
export type {
  ConnectorAdapter,
  ConnectorAdapterContext,
  ConnectorDefinition,
  Credential,
  SendTarget,
} from './types.js';
export type { ConnectorProvider } from './provider.js';
export type { InboundMessage } from './inbox.js';
export { createSocketConnector } from './socket-connector.js';

export { createChannelConnectionControl } from './connection-control.js';
