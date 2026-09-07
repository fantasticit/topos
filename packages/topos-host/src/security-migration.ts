import type { ApprovalRule } from '@topos/core';
import {
  mcpApprovalMatcher,
  migratedMcpApprovalRuleId,
  type McpServerConfig,
} from '@topos/plugin-mcp';

export function legacyMcpApprovalRules(
  servers: readonly McpServerConfig[],
  allowedServerIds: ReadonlySet<string>,
): readonly ApprovalRule[] {
  return servers
    .filter((server) => allowedServerIds.has(server.id))
    .map((server) => ({
      id: migratedMcpApprovalRuleId(server),
      effect: 'allow',
      scope: 'workspace',
      matcher: mcpApprovalMatcher(server),
      enabled: true,
      createdAt: new Date().toISOString(),
      affectsUnattended: true,
    }));
}
