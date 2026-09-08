import type { McpConnectorDefinition, McpConnectorSetupState } from '@topos/plugin-mcp/connectors';
import {
  type McpActivationResult,
  type McpListing,
  type McpTestResult,
} from '@/features/mcp/model/mcp-types.js';

export type { McpConnectorDefinition, McpConnectorSetupState } from '@topos/plugin-mcp/connectors';
export interface McpPort {
  readonly listConnectors?: () => Promise<readonly McpConnectorDefinition[]>;
  readonly connectConnector?: (provider: string) => Promise<McpConnectorSetupState>;
  readonly connectorStatus?: (provider: string) => Promise<McpConnectorSetupState | null>;
  readonly cancelConnector?: (provider: string, id: string) => Promise<unknown>;
  readonly configureManaged?: (
    provider: string,
    fields: Record<string, unknown>,
  ) => Promise<unknown>;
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
