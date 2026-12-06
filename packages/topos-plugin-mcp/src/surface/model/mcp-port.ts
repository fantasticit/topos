import type { McpConnectorDefinition, McpConnectorSetupState } from '@/connectors/index.js';
import {
  type McpActivationResult,
  type McpListing,
  type McpOAuthView,
  type McpTestResult,
} from '@/surface/model/mcp-types.js';

/** 远程服务器授权：开始（返回授权地址）、查询、取消等待、撤销。 */
export type McpOAuthCommand = 'authorize' | 'status' | 'cancel' | 'revoke';

export type { McpConnectorDefinition, McpConnectorSetupState } from '@/connectors/index.js';
export interface McpPort {
  readonly openExternal?: (url: string) => Promise<unknown>;
  readonly listConnectors?: () => Promise<readonly McpConnectorDefinition[]>;
  readonly connectConnector?: (provider: string) => Promise<McpConnectorSetupState>;
  readonly connectorStatus?: (provider: string) => Promise<McpConnectorSetupState | null>;
  readonly cancelConnector?: (provider: string, id: string) => Promise<unknown>;
  readonly configureManaged?: (
    provider: string,
    fields: Record<string, unknown>,
  ) => Promise<unknown>;
  readonly oauth?: (command: McpOAuthCommand, id: string) => Promise<McpOAuthView>;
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
