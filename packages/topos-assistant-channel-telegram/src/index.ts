import type { ConnectorProvider } from '@topos/plugin-assistant-channels/transport';
import { createAdapter } from './adapter.js';
import { DEFINITION } from './definition.js';
export { createAdapter };
export const provider: ConnectorProvider = {
  version: '1.0.0',
  definition: DEFINITION,
  createAdapter,
};
