import type { PluginRuntimeContext, PluginRuntimePatch } from '@topos/core';
import { createMcpWorkspaceApprovalPool, type McpWorkspaceApprovalPool } from './approval-pool.js';
import { mcpBoundaryGuard } from './boundary.js';
import { readMcpConfig } from './manage.js';
import { openMcpRuntime, type McpRuntimeDiagnostic } from './runtime.js';
import { mcpToolIntegration } from './tool-extension.js';

export const MCP_APPROVAL_SERVICE = '@topos/plugin-mcp.approvals';

function environmentOf(
  context: PluginRuntimeContext,
): Readonly<Record<string, string | undefined>> {
  return Object.fromEntries(
    Object.entries(context.services.configuration?.('environment') ?? {}).filter(
      (entry): entry is [string, string | undefined] =>
        typeof entry[1] === 'string' || entry[1] === undefined,
    ),
  );
}

export async function mcpRuntimeContribution(
  context: PluginRuntimeContext,
): Promise<PluginRuntimePatch> {
  const { run, config, services } = context;
  if (services.capabilityEnabled?.('mcp') === false) {
    return {};
  }
  if (services.onDispose === undefined) {
    throw new Error('MCP 插件需要运行级资源释放服务。');
  }
  const workspace = run.session.workspace;
  const document = await readMcpConfig(workspace.process.docs);
  const runtime = await openMcpRuntime(document, {
    workspaceRoot: workspace.scope.root,
    environment: environmentOf(context),
    signal: run.signal,
    ...(config.ask === undefined ? {} : { input: config.ask }),
    reservedToolNames: (config.extraTools ?? []).map((tool) => tool.name),
  });
  services.onDispose(() => runtime.close());
  const pool =
    services.scope === undefined
      ? createMcpWorkspaceApprovalPool(workspace.process.docs)
      : await services.scope.resolve<McpWorkspaceApprovalPool>(MCP_APPROVAL_SERVICE);
  const allowed = await pool.begin(run.runId, workspace.scope.dir, document, runtime);
  services.onDispose(() => pool.end(run.runId));
  services.onPermissionApproval?.(({ request }) => {
    const violation = request.violation;
    return violation.kind === 'host.tool' && violation.scope === 'mcp'
      ? pool.allowTool(run.runId, violation.tool)
      : false;
  });
  const report = (diagnostic: McpRuntimeDiagnostic): void =>
    config.events?.({
      type: 'notice',
      level: 'warn',
      code: 'MCP_SERVER_UNAVAILABLE',
      message: `MCP 服务器 ${diagnostic.serverId} 已隔离：${diagnostic.message}`,
    });
  for (const diagnostic of runtime.diagnostics) {
    report(diagnostic);
  }
  const integration = mcpToolIntegration(runtime, report);
  return {
    toolExtensions: [integration.toolExtension],
    toolFinalizers: [integration.toolFinalizer],
    boundaryForTools: (tools) => mcpBoundaryGuard(runtime, tools, undefined, allowed),
  };
}
