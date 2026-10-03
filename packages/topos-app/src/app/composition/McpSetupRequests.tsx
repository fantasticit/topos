import { useCallback, type ReactNode } from 'react';
import {
  RequestConfigurationProvider,
  type ConfigurationRenderer,
} from '@/features/conversation/index.js';
import { McpSetupAnswer } from '@/features/mcp/index.js';
import type { McpPort } from '@/features/mcp/model/index.js';
import type { McpServiceRequirement } from '@/features/mcp/model/mcp-types.js';

const MCP_PLUGIN_ID = '@topos/plugin-mcp';
const MCP_SETUP_SURFACE_ID = 'setup-request';

function serviceOf(payload: unknown): McpServiceRequirement | undefined {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return undefined;
  }
  const service = (payload as { service?: unknown }).service;
  if (typeof service !== 'object' || service === null || Array.isArray(service)) {
    return undefined;
  }
  const { serverId, name, toolPatterns } = service as Record<string, unknown>;
  return typeof serverId === 'string' &&
    typeof name === 'string' &&
    Array.isArray(toolPatterns) &&
    toolPatterns.every((pattern) => typeof pattern === 'string')
    ? { serverId, name, toolPatterns }
    : undefined;
}

/** MCP 管理与会话应答之间的跨功能接线只存在于应用装配层。 */
export function McpSetupRequests(props: {
  readonly port?: McpPort | undefined;
  readonly enable?: (() => Promise<void>) | undefined;
  readonly children: ReactNode;
}) {
  const { port, enable } = props;
  const render = useCallback<ConfigurationRenderer>(
    ({ request, pendingId, onAction }) => {
      const configuration = request.configuration;
      if (
        configuration?.pluginId !== MCP_PLUGIN_ID ||
        configuration.surfaceId !== MCP_SETUP_SURFACE_ID
      ) {
        return undefined;
      }
      const service = serviceOf(configuration.payload);
      if (service === undefined) {
        return undefined;
      }
      return (
        <McpSetupAnswer
          key={pendingId}
          request={request}
          service={service}
          port={port}
          enable={enable}
          onChoice={(choiceId) =>
            onAction({
              kind: 'choice',
              choiceId,
              value: request.choices?.find((choice) => choice.id === choiceId)?.label ?? '',
            })
          }
        />
      );
    },
    [port, enable],
  );
  return (
    <RequestConfigurationProvider render={render}>{props.children}</RequestConfigurationProvider>
  );
}
