import type {
  ConnectorProvider,
  ConnectorProviderRegistry,
} from '@topos/plugin-assistant-channels';
import { createWecomAdapter } from './adapter.js';

export { createWecomAdapter } from './adapter.js';

const definition = createWecomAdapter().definition;

export const wecomProvider: ConnectorProvider = Object.freeze({
  version: '1.0.0',
  definition,
  createAdapter: () => createWecomAdapter(),
});

export function activate(registry: ConnectorProviderRegistry): void {
  registry.addConnectorProvider(wecomProvider);
}
