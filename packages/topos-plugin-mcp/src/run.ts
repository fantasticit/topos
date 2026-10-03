import { join } from 'node:path';

import { createApprovalRuleStore, type ApprovalRule, type Tool } from '@topos/core';
import { runContribution, type PluginRunAttachmentContext } from '@topos/plugin-node-api';

import { managedMcpClientFactory, connectorRegistryOf } from './managed-client.js';
import { readMcpConfig } from './manage.js';
import { mcpBoundaryGuard } from './boundary.js';
import { mcpToolIntegration } from './tool-extension.js';
import { openMcpRuntime } from './runtime.js';
import { planMcpRunPreparation } from './preparation.js';
import {
  mcpApprovalMatcher,
  migratedMcpApprovalRuleId,
  readMcpWorkspaceApprovalIds,
} from './workspace-approval.js';
import type { McpServerConfig } from './types.js';

export const MCP_RUN_CONTRIBUTION = 'mcp.runtime';

export const mcpRunContribution = runContribution({
  materialize: async () => ({}),
  prepare: planMcpRunPreparation,
  async attach(context) {
    if (!capabilityEnabled(context.environment.TOPOS_MCP)) {
      return { config: context.config, close: () => undefined };
    }
    const workspace = context.run.session.workspace;
    const config = await readMcpConfig(workspace.process.docs);
    const allowed = await readMcpWorkspaceApprovalIds(
      workspace.process.docs,
      workspace.scope.dir,
      config,
    );
    await migrateLegacyApprovals(context, config.servers, allowed);
    const platform = {
      runtime: workspace.process,
      ...(context.extensionSlots === undefined ? {} : { extensionSlots: context.extensionSlots }),
    };
    const runtime = await openMcpRuntime(config, {
      workspaceRoot: workspace.scope.root,
      environment: context.environment,
      input: context.input,
      signal: context.run.signal,
      clientFactory: managedMcpClientFactory(
        platform,
        connectorRegistryOf(platform),
        join(workspace.process.home, 'users', workspace.userId, 'integrations'),
      ),
    });
    emitDiagnostics(context, runtime.diagnostics);
    const integration = mcpToolIntegration(runtime, (diagnostic) =>
      emitDiagnostics(context, [diagnostic]),
    );
    const base = context.config;
    return {
      config: {
        ...base,
        toolExtensions: [...(base.toolExtensions ?? []), integration.toolExtension],
        toolFinalizers: [...(base.toolFinalizers ?? []), integration.toolFinalizer],
        boundaryForTools: (tools: readonly Tool[]) =>
          mcpBoundaryGuard(runtime, tools, base.boundaryForTools?.(tools), allowed),
      },
      close: () => runtime.close(),
    };
  },
});

function capabilityEnabled(raw: string | undefined): boolean {
  if (raw === undefined) {
    return true;
  }
  const normalized = raw.trim().toLowerCase();
  return normalized !== '0' && normalized !== 'false' && normalized !== 'off' && normalized !== '';
}

async function migrateLegacyApprovals(
  context: PluginRunAttachmentContext,
  servers: readonly McpServerConfig[],
  allowed: ReadonlySet<string>,
): Promise<void> {
  const workspace = context.run.session.workspace;
  const docs = workspace.process.storage.createDocStore(
    workspace.process.layout.workspace(workspace.userId, workspace.workspaceId).security,
  );
  const store = createApprovalRuleStore(docs);
  for (const server of servers) {
    if (!allowed.has(server.id)) {
      continue;
    }
    const rule: ApprovalRule = {
      id: migratedMcpApprovalRuleId(server),
      effect: 'allow',
      scope: 'workspace',
      matcher: mcpApprovalMatcher(server),
      enabled: true,
      createdAt: new Date().toISOString(),
      affectsUnattended: true,
    };
    await store.migrate(rule);
  }
}

function emitDiagnostics(
  context: PluginRunAttachmentContext,
  diagnostics: readonly { readonly serverId: string; readonly message: string }[],
): void {
  for (const diagnostic of diagnostics) {
    context.events({
      type: 'notice',
      level: 'warn',
      code: 'MCP_SERVER_UNAVAILABLE',
      message: `MCP 服务器 ${diagnostic.serverId} 已隔离：${diagnostic.message}`,
    });
  }
}
