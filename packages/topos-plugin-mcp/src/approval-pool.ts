import type { DocStore } from '@topos/core';
import {
  allowMcpServerInWorkspace,
  mcpServerConnectionDigest,
  readMcpWorkspaceApprovalIds,
} from './workspace-approval.js';
import type { McpRuntime } from './runtime.js';
import type { McpConfigDoc, McpServerConfig } from './types.js';

interface ActiveApprovalSet {
  readonly workspaceDir: string;
  readonly allowed: Set<string>;
  readonly servers: ReadonlyMap<string, McpServerConfig>;
  readonly toolServerIds: ReadonlyMap<string, string>;
}

export interface McpWorkspaceApprovalPool {
  begin(
    sessionId: string,
    workspaceDir: string,
    config: McpConfigDoc,
    runtime: McpRuntime,
  ): Promise<ReadonlySet<string>>;
  allowTool(sessionId: string, toolName: string): Promise<boolean>;
  end(sessionId: string): void;
}

export function createMcpWorkspaceApprovalPool(docs: DocStore): McpWorkspaceApprovalPool {
  const active = new Map<string, ActiveApprovalSet>();
  return {
    async begin(sessionId, workspaceDir, config, runtime) {
      const allowed = await readMcpWorkspaceApprovalIds(docs, workspaceDir, config);
      active.set(sessionId, {
        workspaceDir,
        allowed,
        servers: new Map(config.servers.map((server) => [server.id, server])),
        toolServerIds: new Map(
          runtime.tools.flatMap((tool) => {
            const serverId = runtime.serverIdForTool(tool);
            return serverId === undefined ? [] : [[tool.name, serverId] as const];
          }),
        ),
      });
      return allowed;
    },
    async allowTool(sessionId, toolName) {
      const source = active.get(sessionId);
      const serverId = source?.toolServerIds.get(toolName);
      const server = serverId === undefined ? undefined : source?.servers.get(serverId);
      if (source === undefined || serverId === undefined || server === undefined) {
        return false;
      }
      await allowMcpServerInWorkspace(docs, source.workspaceDir, server);
      const digest = mcpServerConnectionDigest(server);
      for (const entry of active.values()) {
        const candidate = entry.servers.get(serverId);
        if (
          entry.workspaceDir === source.workspaceDir &&
          candidate !== undefined &&
          mcpServerConnectionDigest(candidate) === digest
        ) {
          entry.allowed.add(serverId);
        }
      }
      return true;
    },
    end(sessionId) {
      active.delete(sessionId);
    },
  };
}
