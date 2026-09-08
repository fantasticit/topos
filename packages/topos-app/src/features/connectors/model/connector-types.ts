export type {
  AuthState,
  Binding,
  Connection,
  ConnectorDefinition,
  Delivery,
} from '@topos/plugin-assistant-channels';
import type {
  Binding,
  Connection,
  ConnectorDefinition,
  Delivery,
} from '@topos/plugin-assistant-channels';

export type ConnectorDraft = Omit<Connection, 'id' | 'provider' | 'revision' | 'health'>;

export interface ConnectorListing {
  catalog: ConnectorDefinition[];
  connections: Connection[];
  bindings: Binding[];
  deliveries: Omit<Delivery, 'parts'>[];
  workspaces: { id: string; name: string }[];
}
