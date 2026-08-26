import { useMemo } from 'react';

import type { HostBridge } from './host-bridge.js';
import {
  importMcp,
  loadMcp,
  removeMcp,
  setMcpEnabled,
  testMcp,
  upsertMcp,
  type McpListing,
  type McpTestResult,
} from './mcp-commands.js';

export interface McpPort {
  readonly load: () => Promise<McpListing>;
  readonly upsert: (server: Record<string, unknown>) => Promise<McpListing>;
  readonly remove: (id: string) => Promise<McpListing>;
  readonly setEnabled: (id: string, enabled: boolean) => Promise<McpListing>;
  readonly test: (id: string) => Promise<McpTestResult>;
  readonly import: (
    document: unknown,
    replace: boolean,
  ) => Promise<{
    readonly config: McpListing;
    readonly errors: readonly { id: string; message: string }[];
  }>;
}

export function useMcp(bridge: HostBridge | undefined): McpPort | undefined {
  return useMemo(
    () =>
      bridge === undefined
        ? undefined
        : {
            load: () => loadMcp(bridge),
            upsert: (server) => upsertMcp(bridge, server),
            remove: (id) => removeMcp(bridge, id),
            setEnabled: (id, enabled) => setMcpEnabled(bridge, id, enabled),
            test: (id) => testMcp(bridge, id),
            import: (document, replace) => importMcp(bridge, document, replace),
          },
    [bridge],
  );
}
