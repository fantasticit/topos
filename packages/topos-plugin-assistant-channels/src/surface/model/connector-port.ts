import type { SummaryPort } from './summary-port.js';
import type { AuthState, Connection, ConnectorDraft, ConnectorListing } from './connector-types.js';
export interface ConnectorPort {
  readonly summaries?: SummaryPort;
  readonly routing?: { workspaceId: string; sandboxMode: 'read-only' | 'workspace-write' };
  readonly assistants?: AssistantPort;
  readonly load: () => Promise<ConnectorListing>;
  readonly begin: (
    provider: string,
    credential: Record<string, string>,
    connectionId?: string,
  ) => Promise<AuthState>;
  readonly poll: (id: string, code?: string) => Promise<AuthState>;
  readonly cancel: (id: string) => Promise<unknown>;
  readonly configure: (id: string, draft: ConnectorDraft, revision?: number) => Promise<unknown>;
  readonly update: (connection: Connection, receive: boolean, send: boolean) => Promise<unknown>;
  readonly remove: (connection: Connection) => Promise<unknown>;
  readonly testSend: (bindingId: string, id: string) => Promise<unknown>;
  readonly retry: (id: string, confirmed?: boolean) => Promise<unknown>;
}
import type { AssistantPort } from './assistant-types.js';
