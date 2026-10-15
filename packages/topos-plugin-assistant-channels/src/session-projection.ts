import { sessionProjectionContribution } from '@topos/plugin-node-api';

import { assertConnectorProvider, type ConnectorProvider } from './provider.js';
import { createConnectorStore } from './store.js';
import { assistantRoutingStore, assistantStore } from './assistant-store.js';

export const ASSISTANT_SESSION_PROJECTION = 'assistant-channels.sessions';
export const ASSISTANT_CONNECTOR_SLOT = '@topos/plugin-assistant-channels.connectors';

function providersOf(values: readonly { value(): unknown }[]): readonly ConnectorProvider[] {
  return values.map((lease) => {
    const value = lease.value();
    assertConnectorProvider(value);
    return value;
  });
}

/** 固定会话的展示语义由消息通道插件拥有，平台不再靠会话标识前缀猜测。 */
export const assistantChannelSessionProjection = sessionProjectionContribution({
  async project({ runtime, userId, extensionSlots, session }) {
    const state = await assistantRoutingStore(
      createConnectorStore(runtime.docs, userId),
      assistantStore(runtime.docs, userId),
    ).read();
    const binding = state.bindings.find((candidate) => candidate.sessionId === session.sessionId);
    const connection = state.connections.find(
      (candidate) =>
        candidate.id === binding?.connectionId || candidate.targetSessionId === session.sessionId,
    );
    if (connection === undefined) {
      return undefined;
    }
    const providers = providersOf(extensionSlots.consumers(ASSISTANT_CONNECTOR_SLOT));
    const icon = providers.find((provider) => provider.definition.id === connection.provider)
      ?.definition.icon;
    return {
      title: connection.name,
      ...(icon === undefined ? {} : { icon }),
      pinned: true,
      notifyNeedsInput: false,
    };
  },
});
