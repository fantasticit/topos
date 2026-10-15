/** Automation 对消息目标目录所需的最窄只读端口；目录 owner 与平台共享 UI 均不泄漏进来。 */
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
