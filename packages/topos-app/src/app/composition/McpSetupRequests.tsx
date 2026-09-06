import { useCallback, type ReactNode } from 'react';
import {
  RequestConfigurationProvider,
  type ConfigurationRenderer,
} from '@/features/conversation/index.js';
import { McpSetupAnswer } from '@/features/mcp/index.js';
import type { McpPort } from '@/features/mcp/model/index.js';

/** MCP 管理与会话应答之间的跨功能接线只存在于应用装配层。 */
export function McpSetupRequests(props: {
  readonly port?: McpPort | undefined;
  readonly enable?: (() => Promise<void>) | undefined;
  readonly children: ReactNode;
}) {
  const { port, enable } = props;
  const render = useCallback<ConfigurationRenderer>(
    ({ request, pendingId, onAction }) => {
      if (request.configuration?.kind !== 'mcp') {
        return undefined;
      }
      return (
        <McpSetupAnswer
          key={pendingId}
          request={request}
          service={request.configuration.service}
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
