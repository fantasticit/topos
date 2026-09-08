import {
  createMcpConnectorRegistry,
  type McpConnectorSetup,
  type McpConnectorSetupState,
} from '@topos/plugin-mcp/connectors';
import type { ToposHost } from '../host.js';
const states = new WeakMap<ToposHost, ReturnType<typeof createState>>();
function createState() {
  return {
    registry: createMcpConnectorRegistry(),
    setups: new Map<string, McpConnectorSetup>(),
    terminal: new Map<string, McpConnectorSetupState>(),
    releases: new Map<string, Array<() => void>>(),
    disposed: false,
  };
}
export function connectorState(host: ToposHost) {
  let state = states.get(host);
  if (!state) {
    state = createState();
    states.set(host, state);
  }
  return state;
}
export function stopConnectorSetups(host: ToposHost): void {
  const state = connectorState(host);
  state.disposed = true;
  for (const setup of state.setups.values()) {
    setup.stop();
  }
}
export async function cancelConnectorSetups(host: ToposHost): Promise<void> {
  await Promise.all(
    [...connectorState(host).setups.values()].map(async (setup) => {
      const current = setup.status();
      if (current) {
        await setup.cancel(current.id);
      }
    }),
  );
}
