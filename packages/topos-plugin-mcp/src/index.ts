export {
  DEFAULT_MCP_TOOL_LOADING,
  EMPTY_MCP_CONFIG,
  McpConfigError,
  mcpConfigOf,
  mcpToolLoadingOf,
} from './config.js';
export {
  MCP_GATEWAY_ACTIONS,
  isMcpGatewayDescribe,
  mcpGatewayToolName,
  type McpGatewayMember,
} from './gateway.js';

export {
  MCP_CONFIG_KEY,
  MCP_CONFIG_VERSION,
  type McpConfigDoc,
  type McpConfiguredSummary,
  type McpEnvironmentSecret,
  type McpHttpServerConfig,
  type McpLiteralSecret,
  type McpRedactedConfigDoc,
  type McpRedactedHttpServer,
  type McpRedactedServer,
  type McpRedactedStdioServer,
  type McpServerDraft,
  type McpHttpServerDraft,
  type McpStdioServerDraft,
  type McpSecretSummary,
  type McpSequenceSummary,
  type McpSecretValue,
  type McpServerConfig,
  type McpStdioServerConfig,
  type McpToolApproval,
  type McpToolLoading,
  type SecretPatch,
} from './types.js';

export const MCP_PLUGIN_ID = '@topos/plugin-mcp';

export {
  MCP_EXPERT_EXTENSION_KEY,
  mcpServiceRequirementsOf,
  type McpServiceRequirement,
} from './requirements.js';

export { exposedToolName } from './tool-name.js';
export { MCP_SERVER_ID_PATTERN, isMcpServerId, mcpServerIdOfName } from './server-id.js';
export { mcpToolResult, stableJson } from './result.js';
export { mcpToolExtension, mcpToolIntegration, type McpToolIntegration } from './tool-extension.js';
export { redactMcpConfig } from './redact.js';
export {
  readMcpConfig,
  removeMcpServer,
  setMcpServerApproval,
  setMcpServerEnabled,
  updateMcpConfig,
  upsertMcpServer,
} from './manage.js';
export { importMcpServers, type McpImportError, type McpImportResult } from './import.js';
export {
  openMcpRuntime,
  type McpRuntime,
  type McpRuntimeDiagnostic,
  type McpRuntimeServer,
  type OpenMcpRuntimeOptions,
} from './runtime.js';
export {
  createSdkMcpClient,
  type McpClientFactory,
  type McpClientFactoryOptions,
  type McpClientSession,
} from './sdk-client.js';
export { createMcpElicitationHandler } from './elicitation.js';
export { mcpBoundaryGuard } from './boundary.js';
export { mcpServerDraftOf } from './draft.js';
export {
  allowMcpServerInWorkspace,
  mcpServerAccessAddress,
  mcpServerConnectionDigest,
  mcpApprovalMatcher,
  migratedMcpApprovalRuleId,
  readMcpWorkspaceApprovalIds,
} from './workspace-approval.js';
