import { useMemo } from 'react';

import type { UiControlProxy as HostBridge } from '@topos/ui-extension';
type CapabilityRow = { readonly id: string; readonly enabled: boolean };
import {
  activateMcp,
  importMcp,
  loadMcp,
  removeMcp,
  setMcpEnabled,
  testMcp,
  upsertMcp,
  type McpActivationResult,
  type McpListing,
  type McpTestResult,
} from './mcp-commands.js';

export interface McpPort {
  readonly load: () => Promise<McpListing>;
  readonly upsert: (server: Record<string, unknown>) => Promise<McpListing>;
  readonly remove: (id: string) => Promise<McpListing>;
  readonly setEnabled: (id: string, enabled: boolean) => Promise<McpListing>;
  readonly test: (id: string) => Promise<McpTestResult>;
  readonly activate: (id: string) => Promise<McpActivationResult>;
  readonly import: (
    document: unknown,
    replace: boolean,
  ) => Promise<{
    readonly config: McpListing;
    readonly errors: readonly { id: string; message: string }[];
  }>;
}

export function useMcp(
  bridge: HostBridge | undefined,
  capabilities: readonly CapabilityRow[],
): McpPort | undefined {
  const enabled = capabilities.some((capability) => capability.id === 'mcp' && capability.enabled);
  return useMemo(
    () =>
      bridge === undefined || !enabled
        ? undefined
        : {
            load: () => loadMcp(bridge),
            upsert: (server) => upsertMcp(bridge, server),
            remove: (id) => removeMcp(bridge, id),
            setEnabled: (id, enabled) => setMcpEnabled(bridge, id, enabled),
            test: (id) => testMcp(bridge, id),
            activate: (id) => activateMcp(bridge, id),
            import: (document, replace) => importMcp(bridge, document, replace),
          },
    [bridge, enabled],
  );
}
