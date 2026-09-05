import type { ConnectorProvider, ConnectorProviderRegistry } from '@topos/plugin-connectors';
import { createWeixinAdapter } from './adapter.js';

export { createWeixinAdapter } from './adapter.js';

const definition = createWeixinAdapter().definition;

export const weixinProvider: ConnectorProvider = Object.freeze({
  version: '1.0.0',
  definition,
  createAdapter: createWeixinAdapter,
});

export function activate(registry: ConnectorProviderRegistry): void {
  registry.addConnectorProvider(weixinProvider);
}
