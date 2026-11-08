import type { ConnectorProvider } from '@topos/plugin-assistant-channels';
import { createWelinkAdapter } from './adapter.js';

export { createWelinkAdapter } from './adapter.js';

const definition = createWelinkAdapter().definition;

export const welinkProvider: ConnectorProvider = Object.freeze({
  version: '1.0.0',
  definition,
  createAdapter: () => createWelinkAdapter(),
});
