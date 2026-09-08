import type {
  ConnectorAdapterContext,
  ConnectorProvider,
  ConnectorProviderRegistry,
} from '@topos/plugin-assistant-channels';
import { createWeixinAdapter } from './adapter.js';

export { createWeixinAdapter } from './adapter.js';

const definition = createWeixinAdapter().definition;

export const weixinProvider: ConnectorProvider = Object.freeze({
  version: '1.0.0',
  definition,
  createAdapter: (context: ConnectorAdapterContext) => createWeixinAdapter(fetch, context),
});

export function activate(registry: ConnectorProviderRegistry): void {
  registry.addConnectorProvider(weixinProvider);
}
