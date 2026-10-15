import type { AssistantProfile } from './assistant-types.js';
import type { ConnectorPort } from './connector-port.js';

/** 通道只展示所属助理的数据；服务器仍独立检查所有写入的归属与权限。 */
export function assistantChannelPort(
  port: ConnectorPort,
  assistant: AssistantProfile,
): ConnectorPort {
  return {
    ...port,
    routing: { workspaceId: assistant.workspaceId, sandboxMode: assistant.sandboxMode },
    async load() {
      const all = await port.load();
      const connections = all.connections.filter(
        (one) => (one.assistantId ?? `channel-${one.id}`) === assistant.id,
      );
      const ids = new Set(connections.map((one) => one.id));
      return {
        ...all,
        connections,
        bindings: all.bindings.filter((one) => ids.has(one.connectionId)),
        deliveries: all.deliveries.filter((one) => ids.has(one.connectionId)),
        workspaces: all.workspaces.filter((one) => one.id === assistant.workspaceId),
      };
    },
    configure(id, draft, revision) {
      return port.configure(
        id,
        {
          ...draft,
          assistantId: assistant.id,
          workspaceId: assistant.workspaceId,
          sandboxMode: assistant.sandboxMode,
          ...(assistant.modelProfileId === undefined
            ? {}
            : { modelProfileId: assistant.modelProfileId }),
        },
        revision,
      );
    },
  };
}
