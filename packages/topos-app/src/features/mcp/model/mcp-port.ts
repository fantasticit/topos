import {
  type McpActivationResult,
  type McpListing,
  type McpTestResult,
} from '@/features/mcp/model/mcp-types.js';

export interface McpPort {
  readonly configureManaged?: (
    provider: 'canva' | 'feishu',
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
