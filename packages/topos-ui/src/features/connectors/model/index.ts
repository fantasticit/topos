export interface ConnectorPort {
  readonly load: () => Promise<{
    readonly bindings: readonly {
      id: string;
      workspaceId: string;
      connectionId: string;
      conversation: string;
    }[];
    readonly connections: readonly { id: string; name: string; send: boolean }[];
  }>;
}
