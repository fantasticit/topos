import { join } from 'node:path';
import type { InputResponder } from '@topos/core';
import { openMcpRuntime, type McpConfigDoc, type McpRuntime } from '@topos/plugin-mcp';
import type { ToposHost } from './host.js';
import { managedMcpClientFactory } from './connectors/managed-tools.js';

export async function openHostMcpRuntime(
  host: ToposHost,
  config: McpConfigDoc,
  environment: Readonly<Record<string, string | undefined>>,
  workspaceRoot: string,
  ask: InputResponder,
  signal: AbortSignal,
  reservedToolNames: readonly string[],
): Promise<McpRuntime> {
  return openMcpRuntime(config, {
    clientFactory: managedMcpClientFactory(
      join(host.process.home, 'users', host.userId, 'integrations'),
      host.process.docs,
    ),
    workspaceRoot,
    environment,
    input: ask,
    signal,
    reservedToolNames,
  });
}
